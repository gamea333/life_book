import { isApiError } from '@lifebook/api-client';
import type { UploadResponse } from '@lifebook/shared';
import { api } from '@/lib/api';
import { missingParts, partRange, percentOf, retryDelayMs, uploadedBytes } from './upload-plan';
import {
  deleteStoredUpload,
  saveStoredUpload,
  storedUploadsOf,
  type StoredUpload,
} from './upload-store';

export type UploadPhase = 'starting' | 'uploading' | 'offline' | 'retrying' | 'done' | 'failed';

/** What the upload tray and day pages show for one upload. */
export interface UploadView {
  entryId: string;
  diaryId: string;
  entryDate: string;
  type: StoredUpload['type'];
  label: string;
  sizeBytes: number;
  percent: number;
  phase: UploadPhase;
  error?: string;
  /** When the next automatic retry starts (epoch ms), while `phase` is `retrying`. */
  retryAt?: number;
}

/** Parts uploaded at the same time. */
const PARALLEL_PARTS = 3;
/** Automatic retries before an upload waits for the user's Retry. */
const MAX_ATTEMPTS = 6;
/** A finished upload stays in the tray this long. */
const DONE_VISIBLE_MS = 4_000;

/** A part PUT to storage failed; status 0 means the network did. */
class PartUploadError extends Error {
  constructor(readonly status: number) {
    super(status === 0 ? 'Network error' : `Storage answered ${String(status)}`);
  }
}

/** Codes that a fresh attempt can fix; every other 4xx needs the user. */
const RETRYABLE_CODES = new Set(['UPLOAD_EXPIRED', 'UPLOAD_INCOMPLETE', 'RATE_LIMITED']);

function isRetryable(error: unknown): boolean {
  if (error instanceof PartUploadError) return true;
  if (isApiError(error)) {
    if (error.status >= 500) return true;
    if (error.code) return RETRYABLE_CODES.has(error.code);
    return error.status === 408 || error.status === 429;
  }
  // fetch rejects with a TypeError when the network is down.
  return true;
}

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

function putPart(
  url: string,
  body: Blob,
  signal: AbortSignal,
  onProgress: (loaded: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const onAbort = () => {
      xhr.abort();
    };
    xhr.open('PUT', url);
    xhr.upload.onprogress = (event) => {
      onProgress(event.loaded);
    };
    xhr.onload = () => {
      signal.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new PartUploadError(xhr.status));
    };
    xhr.onerror = () => {
      signal.removeEventListener('abort', onAbort);
      reject(new PartUploadError(0));
    };
    xhr.onabort = () => {
      reject(new DOMException('Upload stopped', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    xhr.send(body);
  });
}

/** Resolves after `ms`, or as soon as the network comes back or `signal` aborts. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener('online', done);
    signal.addEventListener('abort', done);
  });
}

function waitForNetwork(signal: AbortSignal): Promise<void> {
  if (navigator.onLine || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.removeEventListener('online', done);
      signal.removeEventListener('abort', done);
      resolve();
    };
    window.addEventListener('online', done);
    signal.addEventListener('abort', done);
  });
}

export type NewUpload = Omit<StoredUpload, 'userId' | 'createdAt'>;
type EntryListener = (entry: { diaryId: string; entryDate: string }) => void;

/**
 * Sends voice, video and photo files to storage in resumable parts (docs/SPEC.md Section 9.3). Lives
 * outside React, so uploads keep going while the user moves around the app; files wait in
 * IndexedDB, so they also survive a reload. Going offline pauses an upload until the network
 * returns; other failures retry with backoff, then wait for the user.
 */
class UploadManager {
  #userId: string | null = null;
  #views = new Map<string, UploadView>();
  #snapshot: UploadView[] = [];
  #listeners = new Set<() => void>();
  #entryListeners = new Set<EntryListener>();
  #running = new Map<string, AbortController>();
  #stored = new Map<string, StoredUpload>();

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  getSnapshot = () => this.#snapshot;

  /** Called when an upload creates or finishes an entry, so its day page can refresh. */
  onEntryChanged(listener: EntryListener) {
    this.#entryListeners.add(listener);
    return () => {
      this.#entryListeners.delete(listener);
    };
  }

  /** Resumes the signed-in user's unfinished uploads from this device. */
  async resume(userId: string) {
    if (this.#userId === userId) return;
    this.stopAll();
    this.#userId = userId;
    for (const upload of await storedUploadsOf(userId)) {
      if (this.#userId !== userId) return;
      this.#start(upload);
    }
  }

  /** Stops every upload without forgetting them (sign-out clears the stored files). */
  stopAll() {
    for (const controller of this.#running.values()) controller.abort();
    this.#running.clear();
    this.#stored.clear();
    this.#views.clear();
    this.#userId = null;
    this.#publish();
  }

  async add(upload: NewUpload) {
    if (!this.#userId) throw new Error('Sign in to upload');
    const stored: StoredUpload = {
      ...upload,
      userId: this.#userId,
      createdAt: new Date().toISOString(),
    };
    await saveStoredUpload(stored);
    this.#start(stored);
  }

  retry(entryId: string) {
    const upload = this.#stored.get(entryId);
    if (upload && !this.#running.has(entryId)) this.#start(upload);
  }

  /** Stops the upload and discards the recording, along with its unfinished entry. */
  async cancel(entryId: string) {
    this.#running.get(entryId)?.abort();
    this.#running.delete(entryId);
    this.#stored.delete(entryId);
    this.#views.delete(entryId);
    this.#publish();
    await deleteStoredUpload(entryId);
    try {
      await api.entries.remove(entryId);
    } catch {
      // Never created, or already gone; an unfinished entry is cleaned up by the server anyway.
    }
  }

  #start(upload: StoredUpload) {
    const controller = new AbortController();
    this.#running.set(upload.entryId, controller);
    this.#stored.set(upload.entryId, upload);
    this.#set(upload.entryId, {
      entryId: upload.entryId,
      diaryId: upload.diaryId,
      entryDate: upload.entryDate,
      type: upload.type,
      label: upload.label,
      sizeBytes: upload.file.size,
      percent: 0,
      phase: 'starting',
    });
    void this.#run(upload, controller.signal).finally(() => {
      if (this.#running.get(upload.entryId) === controller) this.#running.delete(upload.entryId);
    });
  }

  async #run(upload: StoredUpload, signal: AbortSignal) {
    const id = upload.entryId;
    // A function, because cancelling can happen during any await below.
    const cancelled = () => signal.aborted;
    let attempt = 0;
    while (!cancelled()) {
      try {
        await waitForNetwork(signal);
        if (cancelled()) return;
        await this.#attempt(upload, signal);
        await deleteStoredUpload(id);
        this.#stored.delete(id);
        this.#set(id, { phase: 'done', percent: 100 });
        this.#emitEntry(upload);
        setTimeout(() => {
          if (this.#views.get(id)?.phase === 'done') {
            this.#views.delete(id);
            this.#publish();
          }
        }, DONE_VISIBLE_MS);
        return;
      } catch (error) {
        if (cancelled()) return;
        if (!navigator.onLine) {
          this.#set(id, { phase: 'offline' });
          continue;
        }
        if (!isRetryable(error)) {
          this.#set(id, { phase: 'failed', error: messageOf(error) });
          return;
        }
        attempt += 1;
        if (attempt >= MAX_ATTEMPTS) {
          this.#set(id, { phase: 'failed', error: 'The upload keeps failing. Try again later.' });
          return;
        }
        const delay = retryDelayMs(attempt);
        this.#set(id, { phase: 'retrying', retryAt: Date.now() + delay });
        await pause(delay, signal);
      }
    }
  }

  /** One pass: start or resume the upload, send the missing parts, then complete it. */
  async #attempt(upload: StoredUpload, runSignal: AbortSignal) {
    // Going offline cuts the pass short instead of leaving requests hanging.
    const pass = new AbortController();
    const stop = () => {
      pass.abort();
    };
    runSignal.addEventListener('abort', stop);
    window.addEventListener('offline', stop);
    try {
      const started = await this.#begin(upload, pass.signal);
      if (!started) return; // The server already has this file.
      this.#emitEntry(upload);
      await this.#sendParts(upload, started, pass.signal);
      await api.uploads.complete(started.id, pass.signal);
    } finally {
      runSignal.removeEventListener('abort', stop);
      window.removeEventListener('offline', stop);
    }
  }

  async #begin(upload: StoredUpload, signal: AbortSignal): Promise<UploadResponse | null> {
    try {
      return await api.uploads.create(
        {
          entryId: upload.entryId,
          diaryId: upload.diaryId,
          type: upload.type,
          entryDate: upload.entryDate,
          recordedAt: upload.recordedAt,
          tzOffsetMinutes: upload.tzOffsetMinutes,
          mime: upload.mime,
          sizeBytes: upload.file.size,
          ...(upload.durationSeconds !== undefined && {
            durationSeconds: upload.durationSeconds,
          }),
          ...(upload.caption && { caption: upload.caption }),
        },
        signal,
      );
    } catch (error) {
      // A completion whose answer was lost: the entry already has its file.
      if (isApiError(error, 'BAD_REQUEST')) {
        const entry = await api.entries.get(upload.entryId).catch(() => null);
        if (entry && entry.status !== 'DRAFT' && entry.status !== 'UPLOADING') return null;
      }
      throw error;
    }
  }

  async #sendParts(upload: StoredUpload, started: UploadResponse, signal: AbortSignal) {
    const layout = {
      sizeBytes: started.sizeBytes,
      partSize: started.partSize,
      partCount: started.partCount,
    };
    const queue = missingParts(layout, started.uploadedParts);
    const urls = new Map(started.partUrls.map((p) => [p.partNumber, p.url]));
    const lacking = queue.filter((n) => !urls.has(n));
    for (let i = 0; i < lacking.length; i += 100) {
      const fresh = await api.uploads.partUrls(
        started.id,
        { partNumbers: lacking.slice(i, i + 100) },
        signal,
      );
      for (const part of fresh.partUrls) urls.set(part.partNumber, part.url);
    }

    let confirmed = uploadedBytes(started.uploadedParts);
    const inFlight = new Map<number, number>();
    const report = () => {
      let sent = confirmed;
      for (const loaded of inFlight.values()) sent += loaded;
      this.#set(upload.entryId, {
        phase: 'uploading',
        percent: percentOf(sent, layout.sizeBytes, false),
      });
    };
    report();

    const sendOne = async (partNumber: number) => {
      const { start, end } = partRange(layout, partNumber);
      const body = upload.file.slice(start, end);
      const progress = (loaded: number) => {
        inFlight.set(partNumber, loaded);
        report();
      };
      try {
        await putPart(urls.get(partNumber) ?? '', body, signal, progress);
      } catch (error) {
        // Presigned URLs last an hour; a long pause needs a fresh one.
        if (!(error instanceof PartUploadError) || error.status !== 403) throw error;
        const fresh = await api.uploads.partUrls(started.id, { partNumbers: [partNumber] }, signal);
        await putPart(fresh.partUrls[0]?.url ?? '', body, signal, progress);
      }
      inFlight.delete(partNumber);
      confirmed += end - start;
      report();
    };

    const worker = async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        await sendOne(next);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, queue.length) }, worker));
  }

  #emitEntry(upload: StoredUpload) {
    for (const listener of this.#entryListeners)
      listener({ diaryId: upload.diaryId, entryDate: upload.entryDate });
  }

  #set(entryId: string, change: Partial<UploadView>) {
    const current = this.#views.get(entryId);
    if (!current && !('entryId' in change)) return;
    const next = { ...current, ...change } as UploadView;
    if (change.phase && change.phase !== 'retrying') delete next.retryAt;
    if (change.phase && change.phase !== 'failed') delete next.error;
    this.#views.set(entryId, next);
    this.#publish();
  }

  #publish() {
    this.#snapshot = [...this.#views.values()];
    for (const listener of this.#listeners) listener();
  }
}

function messageOf(error: unknown): string {
  if (isApiError(error)) return error.message;
  if (isAbort(error)) return 'Stopped';
  return 'Something went wrong while uploading.';
}

export const uploadManager = new UploadManager();
