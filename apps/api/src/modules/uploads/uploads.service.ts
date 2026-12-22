import { randomUUID } from 'node:crypto';
import { appendOutboxEvent, schema, transitionEntry, type Transaction } from '@lifebook/db';
import {
  AppError,
  baseMimeType,
  isAllowedMimeType,
  GUEST_LIMITS,
  mediaLimitsFor,
  PHOTO_LIMITS,
  type CreateUploadRequest,
  type PartUrl,
  type PartUrlsResponse,
  type UploadResponse,
} from '@lifebook/shared';
import { storageKeys, type ObjectStore, type UploadedPart } from '@lifebook/storage';
import { and, eq, gt, sql, sum } from 'drizzle-orm';
import type { UserCipher } from '@lifebook/crypto';
import { isGuest } from '../demo/guest-allowance';
import { ensureMediaEntry, requireEntryForUpdate } from '../entries/entries.service';

const { entries, mediaAssets, uploads, users } = schema;
type UploadRow = typeof uploads.$inferSelect;

/** Presigned part URLs are short-lived; clients ask for fresh ones (docs/SPEC.md Phase 1.5). */
export const PART_URL_TTL_SECONDS = 60 * 60;
/** An upload not completed within a day is abandoned (scenario U2). */
export const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

export interface UploadSettings {
  partSizeBytes: number;
  quotaBytes: number;
}

export interface UploadDeps {
  store: ObjectStore;
  settings: UploadSettings;
}

const partCountOf = (row: Pick<UploadRow, 'sizeBytes' | 'partSize'>) =>
  Math.ceil(row.sizeBytes / row.partSize);

/** Expected size of each part: all full-size except the last. */
export function expectedPartSize(
  row: Pick<UploadRow, 'sizeBytes' | 'partSize'>,
  partNumber: number,
): number {
  const count = partCountOf(row);
  return partNumber < count ? row.partSize : row.sizeBytes - row.partSize * (count - 1);
}

const isActive = (row: UploadRow, now: Date) =>
  row.status === 'initiated' && row.expiresAt.getTime() > now.getTime();

async function presignParts(
  store: ObjectStore,
  row: UploadRow,
  partNumbers: number[],
): Promise<PartUrl[]> {
  return Promise.all(
    partNumbers.map(async (partNumber) => ({
      partNumber,
      url: await store.presignUploadPart(
        row.storageKey,
        row.s3UploadId,
        partNumber,
        PART_URL_TTL_SECONDS,
      ),
    })),
  );
}

/** The upload's state, with URLs for every part still missing while it is in progress. */
async function describe(
  store: ObjectStore,
  row: UploadRow,
  now: Date,
  stored?: UploadedPart[] | null,
): Promise<UploadResponse> {
  const count = partCountOf(row);
  let status = row.status;
  let uploaded: UploadedPart[] = [];
  let partUrls: PartUrl[] = [];
  if (status === 'initiated') {
    const parts =
      stored === undefined ? await store.listParts(row.storageKey, row.s3UploadId) : stored;
    // Past its expiry, or discarded by the storage lifecycle rule: the job will finalise it.
    if (!isActive(row, now) || parts === null) status = 'expired';
    else {
      uploaded = parts.filter((p) => p.partNumber <= count);
      const have = new Set(uploaded.map((p) => p.partNumber));
      const missing = Array.from({ length: count }, (_, i) => i + 1).filter((n) => !have.has(n));
      partUrls = await presignParts(store, row, missing);
    }
  } else if (status === 'completed') {
    uploaded = Array.from({ length: count }, (_, i) => ({
      partNumber: i + 1,
      sizeBytes: expectedPartSize(row, i + 1),
      etag: '',
    }));
  }
  return {
    id: row.id,
    entryId: row.entryId,
    status,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    partSize: row.partSize,
    partCount: count,
    expiresAt: row.expiresAt.toISOString(),
    uploadedParts: uploaded.map(({ partNumber, sizeBytes }) => ({ partNumber, sizeBytes })),
    partUrls,
    partUrlsExpireAt:
      partUrls.length > 0
        ? new Date(now.getTime() + PART_URL_TTL_SECONDS * 1000).toISOString()
        : null,
  };
}

const inMinutes = (seconds: number) =>
  seconds === 60 ? '1 minute' : `${String(seconds / 60)} minutes`;

function checkLimits(body: CreateUploadRequest, guest: boolean): void {
  if (body.type === 'image') {
    if (!isAllowedMimeType('image', body.mime)) {
      throw new AppError(
        'UNSUPPORTED_MEDIA_TYPE',
        `Photos must be one of: ${PHOTO_LIMITS.mimeTypes.join(', ')}`,
      );
    }
    if (body.sizeBytes > PHOTO_LIMITS.maxBytes) {
      throw new AppError(
        'UPLOAD_TOO_LARGE',
        `Photos are limited to ${String(PHOTO_LIMITS.maxBytes / 1024 / 1024)} MB`,
      );
    }
    return;
  }
  const limits = mediaLimitsFor(body.type, { guest });
  if (!isAllowedMimeType(body.type, body.mime)) {
    throw new AppError(
      'UNSUPPORTED_MEDIA_TYPE',
      `${body.type === 'audio' ? 'Audio' : 'Video'} must be one of: ${limits.mimeTypes.join(', ')}`,
    );
  }
  if (body.sizeBytes > limits.maxBytes) {
    throw new AppError(
      'UPLOAD_TOO_LARGE',
      `${body.type === 'audio' ? 'Audio' : 'Video'} files are limited to ${String(limits.maxBytes / 1024 / 1024)} MB`,
    );
  }
  if (body.durationSeconds !== undefined && body.durationSeconds > limits.maxDurationSeconds) {
    throw new AppError(
      'MEDIA_TOO_LONG',
      `${body.type === 'audio' ? 'Recordings' : 'Videos'} are limited to ${inMinutes(limits.maxDurationSeconds)}`,
    );
  }
}

/** Abandons an upload: its parts are discarded and it can no longer be completed. */
async function endUpload(
  tx: Transaction,
  store: ObjectStore,
  row: UploadRow,
  status: 'aborted' | 'expired',
): Promise<void> {
  await store.abortMultipartUpload(row.storageKey, row.s3UploadId);
  await tx.update(uploads).set({ status }).where(eq(uploads.id, row.id));
}

/** Storage the user has used or reserved by uploads still in progress. */
async function committedBytes(tx: Transaction, userId: string, now: Date) {
  const [user] = await tx
    .select({ used: users.storageUsedBytes })
    .from(users)
    .where(eq(users.id, userId));
  const [reserved] = await tx
    .select({ bytes: sum(uploads.sizeBytes).mapWith(Number) })
    .from(uploads)
    .where(and(eq(uploads.status, 'initiated'), gt(uploads.expiresAt, now)));
  return (user?.used ?? 0) + (reserved?.bytes ?? 0);
}

/**
 * Starts the upload of a voice, video or photo entry's file, creating the entry if needed (POST
 * /uploads). Repeating the call for a file already uploading resumes that upload, so retries
 * and app restarts are safe. Must run inside withUser(userId).
 */
export async function createUpload(
  tx: Transaction,
  { store, settings }: UploadDeps,
  cipher: UserCipher,
  userId: string,
  body: CreateUploadRequest,
  now: Date,
): Promise<{ upload: UploadResponse; created: boolean }> {
  const guest = await isGuest(tx, userId);
  checkLimits(body, guest);
  const mime = baseMimeType(body.mime);
  const entry = await ensureMediaEntry(tx, cipher, userId, { id: body.entryId, ...body }, now);

  const [completed] = await tx
    .select({ id: uploads.id })
    .from(uploads)
    .where(and(eq(uploads.entryId, entry.id), eq(uploads.status, 'completed')));
  if (completed) throw new AppError('BAD_REQUEST', 'This entry already has its file');

  const [active] = await tx
    .select()
    .from(uploads)
    .where(and(eq(uploads.entryId, entry.id), eq(uploads.status, 'initiated')))
    .for('update');
  if (active) {
    if (isActive(active, now) && active.mime === mime && active.sizeBytes === body.sizeBytes) {
      const state = await describe(store, active, now);
      if (state.status === 'initiated') return { upload: state, created: false };
    }
    // A different file for the same entry, or an upload storage no longer has: start over.
    await endUpload(tx, store, active, isActive(active, now) ? 'aborted' : 'expired');
  }

  const quotaBytes = guest
    ? Math.min(settings.quotaBytes, GUEST_LIMITS.storageBytes)
    : settings.quotaBytes;
  if ((await committedBytes(tx, userId, now)) + body.sizeBytes > quotaBytes) {
    throw new AppError(
      'STORAGE_QUOTA_EXCEEDED',
      `Your storage is limited to ${String(Math.round(quotaBytes / 1024 / 1024))} MB`,
    );
  }

  const id = randomUUID();
  const storageKey = storageKeys.inbox(userId, id);
  // If this transaction rolls back, the storage lifecycle rule removes the orphaned upload.
  const s3UploadId = await store.createMultipartUpload(storageKey, mime);
  const [row] = await tx
    .insert(uploads)
    .values({
      id,
      userId,
      entryId: entry.id,
      storageKey,
      s3UploadId,
      mime,
      sizeBytes: body.sizeBytes,
      sha256: body.sha256 ?? null,
      partSize: settings.partSizeBytes,
      expiresAt: new Date(now.getTime() + UPLOAD_TTL_MS),
    })
    .returning();
  if (entry.status !== 'UPLOADING') await transitionEntry(tx, entry.id, 'UPLOADING');
  return { upload: await describe(store, row as UploadRow, now, []), created: true };
}

async function requireUpload(tx: Transaction, id: string, forUpdate = false): Promise<UploadRow> {
  const query = tx.select().from(uploads).where(eq(uploads.id, id));
  const [row] = forUpdate ? await query.for('update') : await query;
  if (!row) throw new AppError('NOT_FOUND', 'Upload not found');
  return row;
}

/** Upload state for resuming: stored parts and URLs for the rest (GET /uploads/{id}). */
export async function getUpload(
  tx: Transaction,
  store: ObjectStore,
  id: string,
  now: Date,
): Promise<UploadResponse> {
  return describe(store, await requireUpload(tx, id), now);
}

/** Fresh URLs for parts whose URLs expired (POST /uploads/{id}/parts). */
export async function partUrls(
  tx: Transaction,
  store: ObjectStore,
  id: string,
  partNumbers: number[],
  now: Date,
): Promise<PartUrlsResponse> {
  const row = await requireUpload(tx, id);
  if (!isActive(row, now)) throw new AppError('UPLOAD_EXPIRED');
  const count = partCountOf(row);
  const invalid = partNumbers.filter((n) => n > count);
  if (invalid.length > 0) {
    throw new AppError('VALIDATION_FAILED', `This upload has ${String(count)} parts`, [
      { path: 'body.partNumbers', message: `Unknown parts: ${invalid.join(', ')}` },
    ]);
  }
  return {
    partUrls: await presignParts(store, row, [...new Set(partNumbers)]),
    expiresAt: new Date(now.getTime() + PART_URL_TTL_SECONDS * 1000).toISOString(),
  };
}

/** Every part present with the size the declared file size implies; otherwise UPLOAD_INCOMPLETE. */
function verifyParts(row: UploadRow, stored: UploadedPart[]): UploadedPart[] {
  const count = partCountOf(row);
  const byNumber = new Map(stored.map((p) => [p.partNumber, p]));
  const missing: number[] = [];
  const problems: string[] = [];
  const parts: UploadedPart[] = [];
  for (let n = 1; n <= count; n++) {
    const part = byNumber.get(n);
    if (!part) missing.push(n);
    else if (part.sizeBytes !== expectedPartSize(row, n)) {
      problems.push(
        `part ${String(n)} is ${String(part.sizeBytes)} bytes, expected ${String(expectedPartSize(row, n))}`,
      );
    } else parts.push(part);
  }
  if (missing.length > 0) problems.unshift(`missing parts ${missing.join(', ')}`);
  if (problems.length > 0)
    throw new AppError('UPLOAD_INCOMPLETE', `Upload incomplete: ${problems.join('; ')}`);
  return parts;
}

/**
 * Assembles the parts into the inbox object, checks its size and hands the entry to media
 * processing (POST /uploads/{id}/complete). Idempotent: completing twice returns the same state,
 * and a completion whose database step failed after storage finished is picked up on retry.
 */
export async function completeUpload(
  tx: Transaction,
  store: ObjectStore,
  id: string,
  now: Date,
): Promise<UploadResponse> {
  const row = await requireUpload(tx, id, true);
  if (row.status === 'completed') return describe(store, row, now);
  if (!isActive(row, now)) throw new AppError('UPLOAD_EXPIRED');

  const entry = await requireEntryForUpdate(tx, row.entryId);
  const stored = await store.listParts(row.storageKey, row.s3UploadId);
  if (stored) {
    await store.completeMultipartUpload(row.storageKey, row.s3UploadId, verifyParts(row, stored));
  }
  // No multipart upload left: either a previous attempt assembled it, or it is gone.
  const size = await store.objectSize(row.storageKey);
  if (size === null) throw new AppError('UPLOAD_EXPIRED');
  if (size !== row.sizeBytes) {
    // Nothing usable was stored; the client starts a new upload for the entry.
    await store.deleteObject(row.storageKey);
    throw new AppError(
      'UPLOAD_INCOMPLETE',
      `Uploaded ${String(size)} bytes, expected ${String(row.sizeBytes)}`,
    );
  }

  const [completed] = await tx
    .update(uploads)
    .set({ status: 'completed' })
    .where(eq(uploads.id, row.id))
    .returning();
  await tx.insert(mediaAssets).values({
    entryId: row.entryId,
    userId: row.userId,
    kind: 'original_inbox',
    storageKey: row.storageKey,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    // The raw file is plaintext until processing encrypts it and deletes the inbox copy.
    encrypted: false,
    sha256: row.sha256,
  });
  await tx
    .update(users)
    .set({ storageUsedBytes: sql`${users.storageUsedBytes} + ${row.sizeBytes}` })
    .where(eq(users.id, row.userId));
  await transitionEntry(tx, entry.id, 'UPLOADED');
  await appendOutboxEvent(tx, {
    type: 'media.uploaded',
    entryId: row.entryId,
    userId: row.userId,
    uploadId: row.id,
  });
  return describe(store, completed as UploadRow, now);
}

/** Cancels an upload in progress (DELETE /uploads/{id}). Idempotent. */
export async function abortUpload(tx: Transaction, store: ObjectStore, id: string): Promise<void> {
  const row = await requireUpload(tx, id, true);
  if (row.status === 'completed') {
    throw new AppError('BAD_REQUEST', 'This upload is complete; delete the entry instead');
  }
  if (row.status !== 'initiated') return;
  await endUpload(tx, store, row, 'aborted');
  const [entry] = await tx.select().from(entries).where(eq(entries.id, row.entryId));
  if (entry?.status === 'UPLOADING') await transitionEntry(tx, entry.id, 'DRAFT');
}
