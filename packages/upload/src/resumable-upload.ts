import { isApiError } from '@lifebook/api-client';
import type {
  CreateUploadRequest,
  PartUrlsRequest,
  PartUrlsResponse,
  UploadResponse,
} from '@lifebook/shared';

/** The upload endpoints the client needs (the `uploads` section of `createApiClient`). */
export interface UploadsApi {
  create: (body: CreateUploadRequest, signal?: AbortSignal) => Promise<UploadResponse>;
  get: (id: string, signal?: AbortSignal) => Promise<UploadResponse>;
  partUrls: (id: string, body: PartUrlsRequest, signal?: AbortSignal) => Promise<PartUrlsResponse>;
  complete: (id: string, signal?: AbortSignal) => Promise<UploadResponse>;
}

/**
 * The file being uploaded. Browsers wrap a Blob or File (`blobSource`); React Native supplies a
 * reader over the file on disk. `read` returns the bytes of [start, end).
 */
export interface UploadSource {
  size: number;
  read: (start: number, end: number) => Promise<Blob | ArrayBuffer | Uint8Array<ArrayBuffer>>;
}

export const blobSource = (blob: Blob): UploadSource => ({
  size: blob.size,
  read: (start, end) => Promise.resolve(blob.slice(start, end)),
});

export interface UploadProgress {
  uploadedBytes: number;
  totalBytes: number;
}

export interface ResumableUploadOptions {
  api: UploadsApi;
  source: UploadSource;
  /**
   * Starting again with the same request resumes the upload in progress for that entry and
   * file, so a restarted app needs nothing but the request. With only an upload id, resumes it.
   */
  start: { request: CreateUploadRequest } | { uploadId: string };
  /** Parts in flight at once (docs/SPEC.md Phase 1.5: 3). */
  concurrency?: number;
  /** Attempts per part before giving up. */
  maxAttempts?: number;
  /** First retry delay; doubles each attempt, with jitter. */
  retryDelayMs?: number;
  signal?: AbortSignal;
  /** Called once the upload exists, so callers can remember its id (e.g. in IndexedDB). */
  onStart?: (upload: UploadResponse) => void;
  onProgress?: (progress: UploadProgress) => void;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class UploadFailedError extends Error {
  override readonly name = 'UploadFailedError';
}

/** URLs are renewed when this close to expiry. */
const URL_RENEW_MARGIN_MS = 60_000;
const MAX_URLS_PER_REQUEST = 100;

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError';

/** Network failures and server errors are worth retrying; client errors are not. */
const isRetryable = (error: unknown) =>
  !isAbort(error) && (!isApiError(error) || error.status >= 500 || error.status === 429);

/**
 * Uploads a file directly to storage in parts (docs/SPEC.md Section 9.3): resumes from the parts
 * the server already has, sends several parts at once, retries failures with exponential
 * backoff, renews expired part URLs, then completes. Resolves with the completed upload.
 */
export async function uploadResumable(options: ResumableUploadOptions): Promise<UploadResponse> {
  const {
    api,
    source,
    start,
    concurrency = 3,
    maxAttempts = 5,
    retryDelayMs = 500,
    signal,
    onStart,
    onProgress,
    fetch: fetchFn = globalThis.fetch.bind(globalThis),
    sleep = defaultSleep,
  } = options;

  const backoff = (attempt: number) =>
    sleep(retryDelayMs * 2 ** (attempt - 1) * (0.75 + Math.random() * 0.5));

  /** Runs `fn`, retrying network and server failures. */
  async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      signal?.throwIfAborted();
      try {
        return await fn();
      } catch (error) {
        if (!isRetryable(error) || attempt >= maxAttempts) throw error;
        await backoff(attempt);
      }
    }
  }

  let upload = await withRetry(() =>
    'request' in start ? api.create(start.request, signal) : api.get(start.uploadId, signal),
  );
  if (upload.sizeBytes !== source.size) {
    throw new UploadFailedError(
      `The file is ${String(source.size)} bytes but the upload expects ${String(upload.sizeBytes)}`,
    );
  }
  onStart?.(upload);

  for (let round = 1; upload.status !== 'completed'; round++) {
    if (upload.status !== 'initiated') {
      throw new UploadFailedError(`The upload is ${upload.status}; start a new one`);
    }
    await sendMissingParts(upload);
    try {
      upload = await withRetry(() => api.complete(upload.id, signal));
    } catch (error) {
      // A part went missing after all (e.g. a lost response hid a failure): fetch the server's
      // view and send what it lacks, once.
      if (!isApiError(error, 'UPLOAD_INCOMPLETE') || round > 1) throw error;
      upload = await withRetry(() => api.get(upload.id, signal));
    }
  }
  return upload;

  async function sendMissingParts(state: UploadResponse): Promise<void> {
    const { id, partSize, sizeBytes } = state;
    const urls = new Map(state.partUrls.map((p) => [p.partNumber, p.url]));
    let urlsExpireAt = state.partUrlsExpireAt ? Date.parse(state.partUrlsExpireAt) : 0;
    const queue = state.partUrls.map((p) => p.partNumber);
    let uploadedBytes = state.uploadedParts.reduce((total, p) => total + p.sizeBytes, 0);
    onProgress?.({ uploadedBytes, totalBytes: sizeBytes });

    // One renewal at a time, shared by every part waiting for a URL.
    let renewing: Promise<void> | null = null;
    const renewUrls = (needed: number) =>
      (renewing ??= (async () => {
        try {
          const wanted = [needed, ...queue.filter((n) => n !== needed)].slice(
            0,
            MAX_URLS_PER_REQUEST,
          );
          const fresh = await withRetry(() => api.partUrls(id, { partNumbers: wanted }, signal));
          for (const p of fresh.partUrls) urls.set(p.partNumber, p.url);
          urlsExpireAt = Date.parse(fresh.expiresAt);
        } finally {
          renewing = null;
        }
      })());

    const urlFor = async (partNumber: number) => {
      if (!urls.has(partNumber) || urlsExpireAt - Date.now() < URL_RENEW_MARGIN_MS) {
        await renewUrls(partNumber);
      }
      const url = urls.get(partNumber);
      if (!url) throw new UploadFailedError(`No URL for part ${String(partNumber)}`);
      return url;
    };

    const sendPart = async (partNumber: number) => {
      const startByte = (partNumber - 1) * partSize;
      const endByte = Math.min(startByte + partSize, sizeBytes);
      for (let attempt = 1; ; attempt++) {
        signal?.throwIfAborted();
        try {
          const response = await fetchFn(await urlFor(partNumber), {
            method: 'PUT',
            body: await source.read(startByte, endByte),
            signal: signal ?? null,
          });
          if (response.ok) break;
          // 403: the presigned URL expired or was rejected; get a new one before retrying.
          if (response.status === 403) urls.delete(partNumber);
          throw new UploadFailedError(
            `Part ${String(partNumber)} failed with HTTP ${String(response.status)}`,
          );
        } catch (error) {
          if (isAbort(error) || attempt >= maxAttempts) throw error;
          await backoff(attempt);
        }
      }
      uploadedBytes += endByte - startByte;
      onProgress?.({ uploadedBytes, totalBytes: sizeBytes });
    };

    let failed = false;
    const worker = async () => {
      // After one part fails for good, the others stop taking new parts.
      for (let next = queue.shift(); next !== undefined && !failed; next = queue.shift()) {
        try {
          await sendPart(next);
        } catch (error) {
          failed = true;
          throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  }
}
