import type { Database } from './client';
import { auditLog } from './schema';

export interface AuditEvent {
  userId: string | null;
  actor: 'user' | 'system' | 'worker';
  action: string;
  targetType?: string;
  targetId?: string;
  ip?: string;
  userAgent?: string;
}

export interface AuditBatcherOptions {
  maxBatch?: number;
  flushIntervalMs?: number;
  onError?: (error: unknown) => void;
}

export interface AuditBatcher {
  record(event: AuditEvent): void;
  flush(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Buffers high-volume audit events (e.g. `decrypt_for_ai`, written once per entry the pipeline
 * decrypts) and inserts them in batches. Events never contain content — ids and actions only.
 */
export function createAuditBatcher(
  db: Database,
  { maxBatch = 100, flushIntervalMs = 2_000, onError = () => undefined }: AuditBatcherOptions = {},
): AuditBatcher {
  let buffer: AuditEvent[] = [];
  let inflight: Promise<void> = Promise.resolve();

  const flush = (): Promise<void> => {
    if (buffer.length === 0) return inflight;
    const batch = buffer;
    buffer = [];
    inflight = inflight
      .then(() => db.insert(auditLog).values(batch))
      .then(
        () => undefined,
        (error: unknown) => {
          onError(error);
        },
      );
    return inflight;
  };

  const timer = setInterval(() => void flush(), flushIntervalMs);
  timer.unref();

  return {
    record(event) {
      buffer.push(event);
      if (buffer.length >= maxBatch) void flush();
    },
    flush,
    async close() {
      clearInterval(timer);
      await flush();
    },
  };
}
