import { ApiError } from '@lifebook/api-client';
import type { CreateUploadRequest, UploadResponse } from '@lifebook/shared';
import { describe, expect, it } from 'vitest';
import { uploadResumable, type UploadsApi } from './resumable-upload';

const PART = 10;

const request: CreateUploadRequest = {
  entryId: '00000000-0000-4000-8000-000000000001',
  diaryId: '00000000-0000-4000-8000-000000000002',
  type: 'audio',
  entryDate: '2026-12-01',
  recordedAt: '2026-12-01T08:00:00Z',
  tzOffsetMinutes: 0,
  mime: 'audio/webm',
  sizeBytes: 45,
};

const bytes = new Uint8Array(45).map((_, i) => i);
const source = {
  size: bytes.length,
  read: (start: number, end: number) => Promise.resolve(bytes.slice(start, end)),
};

/** An in-memory stand-in for the API and storage, with hooks to inject failures. */
function fakeServer({ stored = [] as number[], urlGeneration = 1 } = {}) {
  const parts = new Map<number, Uint8Array>(stored.map((n) => [n, new Uint8Array(PART)]));
  let generation = urlGeneration;
  const puts: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let failNext: ((partNumber: number, attempt: number) => Response | Error | undefined) | null =
    null;
  const attempts = new Map<number, number>();
  const partCount = Math.ceil(request.sizeBytes / PART);
  const missing = () =>
    Array.from({ length: partCount }, (_, i) => i + 1).filter((n) => !parts.has(n));
  const url = (n: number) => `https://storage.test/part/${String(n)}?g=${String(generation)}`;
  const state = (status: UploadResponse['status'] = 'initiated'): UploadResponse => ({
    id: 'upload-1',
    entryId: request.entryId,
    status,
    mime: request.mime,
    sizeBytes: request.sizeBytes,
    partSize: PART,
    partCount,
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    uploadedParts: [...parts].map(([partNumber, b]) => ({ partNumber, sizeBytes: b.length })),
    partUrls: status === 'initiated' ? missing().map((n) => ({ partNumber: n, url: url(n) })) : [],
    partUrlsExpireAt: new Date(Date.now() + 3_600_000).toISOString(),
  });

  const api: UploadsApi & { calls: string[] } = {
    calls: [],
    create: () => {
      api.calls.push('create');
      return Promise.resolve(state());
    },
    get: () => {
      api.calls.push('get');
      return Promise.resolve(state());
    },
    partUrls: (_id, { partNumbers }) => {
      api.calls.push(`partUrls:${partNumbers.join(',')}`);
      return Promise.resolve({
        partUrls: partNumbers.map((n) => ({ partNumber: n, url: url(n) })),
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      });
    },
    complete: () => {
      api.calls.push('complete');
      if (missing().length > 0) {
        return Promise.reject(
          new ApiError(400, {
            type: 'about:blank',
            code: 'UPLOAD_INCOMPLETE',
            status: 400,
            title: 'Incomplete',
            requestId: 'r1',
          }),
        );
      }
      return Promise.resolve(state('completed'));
    },
  };

  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const u = new URL(input instanceof Request ? input.url : input);
    const n = Number(u.pathname.split('/').at(-1));
    const attempt = (attempts.get(n) ?? 0) + 1;
    attempts.set(n, attempt);
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inFlight--;
    const injected = failNext?.(n, attempt);
    if (injected instanceof Error) throw injected;
    if (injected) return injected;
    if (u.searchParams.get('g') !== String(generation)) return new Response(null, { status: 403 });
    const body = new Uint8Array(await new Response(init?.body).arrayBuffer());
    parts.set(n, body);
    puts.push(n);
    return new Response(null, { status: 200, headers: { etag: `"${String(n)}"` } });
  };

  return {
    api,
    fetch: fetch,
    parts,
    puts,
    maxInFlight: () => maxInFlight,
    failWith: (fn: typeof failNext) => {
      failNext = fn;
    },
    expireUrls: () => {
      generation++;
    },
  };
}

const noSleep = () => Promise.resolve();

describe('uploadResumable', () => {
  it('sends every part, at most three at a time, then completes', async () => {
    const server = fakeServer();
    const progress: number[] = [];
    const result = await uploadResumable({
      api: server.api,
      source,
      start: { request },
      fetch: server.fetch,
      onProgress: (p) => progress.push(p.uploadedBytes),
    });
    expect(result.status).toBe('completed');
    expect([...server.parts.keys()].sort()).toEqual([1, 2, 3, 4, 5]);
    // The parts hold the right slices of the file.
    expect([...(server.parts.get(5) ?? [])]).toEqual([40, 41, 42, 43, 44]);
    expect(server.maxInFlight()).toBe(3);
    expect(progress.at(0)).toBe(0);
    expect(progress.at(-1)).toBe(45);
  });

  it('resumes by sending only the parts the server lacks', async () => {
    const server = fakeServer({ stored: [1, 2, 4] });
    const progress: number[] = [];
    await uploadResumable({
      api: server.api,
      source,
      start: { uploadId: 'upload-1' },
      fetch: server.fetch,
      onProgress: (p) => progress.push(p.uploadedBytes),
    });
    expect(server.puts.sort()).toEqual([3, 5]);
    expect(server.api.calls[0]).toBe('get');
    expect(progress[0]).toBe(30);
  });

  it('retries network and server failures with backoff', async () => {
    const server = fakeServer();
    server.failWith((n, attempt) => {
      if (n !== 2) return undefined;
      if (attempt === 1) return new TypeError('network down');
      if (attempt === 2) return new Response(null, { status: 503 });
      return undefined;
    });
    const delays: number[] = [];
    await uploadResumable({
      api: server.api,
      source,
      start: { request },
      fetch: server.fetch,
      retryDelayMs: 100,
      sleep: (ms) => {
        delays.push(ms);
        return Promise.resolve();
      },
    });
    expect(server.parts.has(2)).toBe(true);
    expect(delays).toHaveLength(2);
    expect(delays[1]).toBeGreaterThan(delays[0] ?? 0);
  });

  it('renews part URLs that storage rejects as expired', async () => {
    const server = fakeServer();
    await uploadResumable({
      api: server.api,
      source,
      start: { request },
      fetch: server.fetch,
      sleep: noSleep,
      // The URLs handed out at the start expire before they are used.
      onStart: server.expireUrls,
    });
    expect(server.parts.size).toBe(5);
    expect(server.api.calls.some((c) => c.startsWith('partUrls:'))).toBe(true);
  });

  it('gives up after the last attempt', async () => {
    const server = fakeServer();
    server.failWith((n) => (n === 3 ? new Response(null, { status: 500 }) : undefined));
    await expect(
      uploadResumable({
        api: server.api,
        source,
        start: { request },
        fetch: server.fetch,
        maxAttempts: 3,
        sleep: noSleep,
      }),
    ).rejects.toThrow('Part 3 failed with HTTP 500');
    expect(server.api.calls).not.toContain('complete');
  });

  it('stops when aborted', async () => {
    const server = fakeServer();
    const controller = new AbortController();
    const promise = uploadResumable({
      api: server.api,
      source,
      start: { request },
      fetch: server.fetch,
      signal: controller.signal,
      onProgress: (p) => {
        if (p.uploadedBytes >= 20) controller.abort();
      },
    });
    await expect(promise).rejects.toThrow();
    expect(server.api.calls).not.toContain('complete');
    expect(server.parts.size).toBeLessThan(5);
  });

  it('sends parts the server reports missing at completion', async () => {
    const server = fakeServer();
    let dropped = false;
    const api = {
      ...server.api,
      complete: (id: string) => {
        // Storage lost part 4 after acknowledging it.
        if (!dropped) {
          dropped = true;
          server.parts.delete(4);
        }
        return server.api.complete(id);
      },
    };
    const result = await uploadResumable({ api, source, start: { request }, fetch: server.fetch });
    expect(result.status).toBe('completed');
    expect(server.puts.filter((n) => n === 4)).toHaveLength(2);
  });

  it('refuses a file of a different size than the upload', async () => {
    const server = fakeServer();
    await expect(
      uploadResumable({
        api: server.api,
        source: { ...source, size: 44 },
        start: { request },
        fetch: server.fetch,
      }),
    ).rejects.toThrow('expects 45');
  });
});
