import {
  appendOutboxEvent,
  markDailySummariesStale,
  recordSyncChange,
  schema,
  type DiaryDay,
  type Transaction,
} from '@lifebook/db';
import {
  AppError,
  countWords,
  plainTextToTiptap,
  tiptapToPlainText,
  VersionConflictError,
  type EntryResponse,
  type PatchEntryRequest,
  type PutLockedEntryRequest,
  type PutEntryRequest,
  type TiptapDoc,
  type UploadEntryType,
} from '@lifebook/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { ENTRY_FIELDS, type UserCipher } from '@lifebook/crypto';
import { assertGuestMayAddEntry } from '../demo/guest-allowance';
import { requireDiary } from '../diaries/diaries.service';
import { assertEntryDateAllowed } from './entry-date';

const { chunks, diaries, entries, users } = schema;
export type EntryRow = typeof entries.$inferSelect;

const { title: TITLE, content: CONTENT, note: NOTE } = ENTRY_FIELDS;

export function toEntryResponse(row: EntryRow, cipher: UserCipher): EntryResponse {
  const content = cipher.decryptNullable(CONTENT, row.id, row.contentEnc, row.keyVersion);
  return {
    id: row.id,
    diaryId: row.diaryId,
    type: row.type,
    status: row.status,
    failureCode: row.status === 'FAILED' ? row.failureCode : null,
    entryDate: row.entryDate,
    recordedAt: row.recordedAt.toISOString(),
    tzOffsetMinutes: row.tzOffsetMinutes,
    title: cipher.decryptNullable(TITLE, row.id, row.titleEnc, row.keyVersion),
    // Authenticated encryption guarantees this is the document validated on write.
    content: content === null ? null : (JSON.parse(content) as TiptapDoc),
    note: cipher.decryptNullable(NOTE, row.id, row.noteEnc, row.keyVersion),
    lockedContent: row.lockedContent?.toString('base64') ?? null,
    wordCount: row.wordCount,
    durationSeconds: row.durationSeconds,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function userTimezone(tx: Transaction, userId: string): Promise<string> {
  const [user] = await tx
    .select({ timezone: users.timezone })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new AppError('AUTH_REQUIRED');
  return user.timezone;
}

/** A diary that accepts server-side writes: visible, not deleted, not client-side locked. */
async function requireWritableDiary(tx: Transaction, diaryId: string): Promise<void> {
  const diary = await requireDiary(tx, diaryId);
  // Locked diaries hold client-encrypted content only (scenario D7, docs/SPEC.md Section 14.7).
  if (diary.locked) throw new AppError('DIARY_LOCKED');
}

/** Locks an entry for update. 404 if unknown, another user's or in a deleted diary; 410 if deleted. */
export async function requireEntryForUpdate(tx: Transaction, id: string): Promise<EntryRow> {
  const [found] = await tx
    .select({ entry: entries, diaryDeletedAt: diaries.deletedAt })
    .from(entries)
    .innerJoin(diaries, eq(diaries.id, entries.diaryId))
    .where(eq(entries.id, id))
    .for('update', { of: entries });
  if (!found || found.diaryDeletedAt) throw new AppError('NOT_FOUND', 'Entry not found');
  if (found.entry.deletedAt) throw new AppError('ENTRY_DELETED');
  return found.entry;
}

const contentFingerprint = (cipher: UserCipher, content: TiptapDoc) =>
  cipher.fingerprint(JSON.stringify(content));

interface EntryChanges {
  diaryId: string;
  entryDate: string;
  title: string | null;
  note: string | null;
  content?: { doc: TiptapDoc; fingerprint: string };
}

/**
 * Writes changes with optimistic concurrency. A write that changes nothing succeeds whatever its
 * version (retries are idempotent); otherwise the base version must match (scenario D5).
 */
async function applyChanges(
  tx: Transaction,
  cipher: UserCipher,
  row: EntryRow,
  next: EntryChanges,
  baseVersion: number | undefined,
): Promise<EntryResponse> {
  const current = toEntryResponse(row, cipher);
  const moved = next.diaryId !== row.diaryId || next.entryDate !== row.entryDate;
  const contentChanged = next.content !== undefined && next.content.fingerprint !== row.contentHash;
  const unchanged =
    !moved && !contentChanged && next.title === current.title && next.note === current.note;
  if (unchanged) return current;
  if (baseVersion !== row.version) throw new VersionConflictError(row.version);

  if (next.diaryId !== row.diaryId) await requireWritableDiary(tx, next.diaryId);

  const content = next.content;
  const doc = content?.doc ?? current.content;
  const [updated] = await tx
    .update(entries)
    .set({
      diaryId: next.diaryId,
      entryDate: next.entryDate,
      // Every encrypted column is rewritten, so the whole row is under one key version.
      titleEnc: cipher.encryptNullable(TITLE, row.id, next.title),
      noteEnc: cipher.encryptNullable(NOTE, row.id, next.note),
      contentEnc: cipher.encryptNullable(CONTENT, row.id, doc && JSON.stringify(doc)),
      keyVersion: cipher.keyVersion,
      ...(content && {
        contentHash: content.fingerprint,
        wordCount: countWords(tiptapToPlainText(content.doc)),
        // A photo's caption can change while the photo itself is still being processed.
        ...(row.type === 'text' && { status: 'READY' as const }),
      }),
      version: row.version + 1,
    })
    .where(eq(entries.id, row.id))
    .returning();

  const touchedDays: DiaryDay[] = [{ diaryId: next.diaryId, date: next.entryDate }];
  if (moved) {
    touchedDays.push({ diaryId: row.diaryId, date: row.entryDate });
    // Search chunks carry the entry's diary and date for filtering.
    await tx
      .update(chunks)
      .set({ diaryId: next.diaryId, entryDate: next.entryDate })
      .where(eq(chunks.entryId, row.id));
  }
  await markDailySummariesStale(tx, touchedDays);
  if (contentChanged) {
    await appendOutboxEvent(tx, {
      type: 'entry.text_changed',
      entryId: row.id,
      userId: row.userId,
    });
  }
  await recordSyncChange(tx, row.userId, 'entry', row.id, 'upsert');
  return toEntryResponse(updated as EntryRow, cipher);
}

/** Create-or-update a text entry, or edit a photo's caption (ENT-1, ENT-14, autosave). Must run inside withUser(userId). */
export async function putTextEntry(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  id: string,
  body: PutEntryRequest,
  now: Date,
): Promise<EntryResponse> {
  assertEntryDateAllowed(body.entryDate, await userTimezone(tx, userId), now);
  await requireWritableDiary(tx, body.diaryId);

  const title = body.title || null;
  const fingerprint = contentFingerprint(cipher, body.content);
  const [created] = await tx
    .insert(entries)
    .values({
      id,
      userId,
      diaryId: body.diaryId,
      type: 'text',
      status: 'READY',
      entryDate: body.entryDate,
      recordedAt: new Date(body.recordedAt),
      tzOffsetMinutes: body.tzOffsetMinutes,
      titleEnc: cipher.encryptNullable(TITLE, id, title),
      contentEnc: cipher.encrypt(CONTENT, id, JSON.stringify(body.content)),
      contentHash: fingerprint,
      wordCount: countWords(tiptapToPlainText(body.content)),
      keyVersion: cipher.keyVersion,
    })
    .onConflictDoNothing({ target: entries.id })
    .returning();
  if (created) {
    await assertGuestMayAddEntry(tx, userId);
    await markDailySummariesStale(tx, [{ diaryId: body.diaryId, date: body.entryDate }]);
    await appendOutboxEvent(tx, { type: 'entry.text_changed', entryId: id, userId });
    await recordSyncChange(tx, userId, 'entry', id, 'upsert');
    return toEntryResponse(created, cipher);
  }

  // The id exists: ours (update; scenario M2 if deleted) or, invisible through RLS, another user's.
  const row = await requireEntryForUpdate(tx, id);
  if (row.type !== 'text' && row.type !== 'image')
    throw new AppError('BAD_REQUEST', 'Only text entries and photo captions are written with PUT');
  const note = cipher.decryptNullable(NOTE, row.id, row.noteEnc, row.keyVersion);
  return applyChanges(
    tx,
    cipher,
    row,
    {
      diaryId: body.diaryId,
      entryDate: body.entryDate,
      title,
      note,
      content: { doc: body.content, fingerprint },
    },
    body.version,
  );
}

/** Move to another diary or date, or edit title or note (ENT-9). */
export async function patchEntry(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  id: string,
  { version, ...changes }: PatchEntryRequest,
  now: Date,
): Promise<EntryResponse> {
  const row = await requireEntryForUpdate(tx, id);
  // Its content is sealed on the client; it changes only through PUT /entries/{id}/locked.
  if (row.status === 'LOCKED') throw new AppError('DIARY_LOCKED');
  if (changes.entryDate !== undefined && changes.entryDate !== row.entryDate) {
    assertEntryDateAllowed(changes.entryDate, await userTimezone(tx, userId), now);
  }
  const current = toEntryResponse(row, cipher);
  return applyChanges(
    tx,
    cipher,
    row,
    {
      diaryId: changes.diaryId ?? row.diaryId,
      entryDate: changes.entryDate ?? row.entryDate,
      title: changes.title === undefined ? current.title : changes.title || null,
      note: changes.note === undefined ? current.note : changes.note || null,
    },
    version,
  );
}

export async function getEntry(
  tx: Transaction,
  cipher: UserCipher,
  id: string,
): Promise<EntryResponse> {
  const [found] = await tx
    .select({ entry: entries })
    .from(entries)
    .innerJoin(diaries, and(eq(diaries.id, entries.diaryId), isNull(diaries.deletedAt)))
    .where(eq(entries.id, id));
  if (!found) throw new AppError('NOT_FOUND', 'Entry not found');
  if (found.entry.deletedAt) throw new AppError('ENTRY_DELETED');
  return toEntryResponse(found.entry, cipher);
}

/**
 * Soft delete (ENT-10): hidden at once, purged after the retention period; the day's summary goes
 * stale. Idempotent. Returns false if the entry never existed.
 */
export async function deleteEntry(tx: Transaction, id: string): Promise<boolean> {
  const [row] = await tx.select().from(entries).where(eq(entries.id, id)).for('update');
  if (!row) return false;
  if (row.deletedAt) return true;

  await tx
    .update(entries)
    .set({ deletedAt: new Date(), version: row.version + 1 })
    .where(eq(entries.id, id));
  await markDailySummariesStale(tx, [{ diaryId: row.diaryId, date: row.entryDate }]);
  await appendOutboxEvent(tx, { type: 'entry.deleted', entryId: id, userId: row.userId });
  await recordSyncChange(tx, row.userId, 'entry', id, 'delete');
  return true;
}

export interface MediaEntryInput {
  id: string;
  diaryId: string;
  type: UploadEntryType;
  entryDate: string;
  recordedAt: string;
  tzOffsetMinutes: number;
  title?: string | null | undefined;
  /** Photo entries: the words that go with the picture. */
  caption?: string | undefined;
  durationSeconds?: number | undefined;
}

/**
 * Creates a voice, video or photo entry waiting for its file (ENT-3..5, ENT-14), or returns the existing entry
 * with that client id (a retried or resumed upload). Must run inside withUser(userId).
 */
export async function ensureMediaEntry(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  input: MediaEntryInput,
  now: Date,
): Promise<EntryRow> {
  const caption = input.caption ? plainTextToTiptap(input.caption) : null;
  const [created] = await tx
    .insert(entries)
    .values({
      id: input.id,
      userId,
      diaryId: input.diaryId,
      type: input.type,
      status: 'UPLOADING',
      entryDate: input.entryDate,
      recordedAt: new Date(input.recordedAt),
      tzOffsetMinutes: input.tzOffsetMinutes,
      titleEnc: cipher.encryptNullable(TITLE, input.id, input.title || null),
      ...(caption && {
        contentEnc: cipher.encrypt(CONTENT, input.id, JSON.stringify(caption)),
        contentHash: contentFingerprint(cipher, caption),
        wordCount: countWords(tiptapToPlainText(caption)),
      }),
      durationSeconds:
        input.durationSeconds === undefined ? null : Math.round(input.durationSeconds),
      keyVersion: cipher.keyVersion,
    })
    .onConflictDoNothing({ target: entries.id })
    .returning();
  if (!created) {
    const row = await requireEntryForUpdate(tx, input.id);
    if (row.type !== input.type) {
      throw new AppError('BAD_REQUEST', `Entry ${input.id} is of another type`);
    }
    return row;
  }
  // Validated only for new entries: an existing entry keeps the date it was created with.
  assertEntryDateAllowed(input.entryDate, await userTimezone(tx, userId), now);
  await requireWritableDiary(tx, input.diaryId);
  await assertGuestMayAddEntry(tx, userId);
  await markDailySummariesStale(tx, [{ diaryId: input.diaryId, date: input.entryDate }]);
  await recordSyncChange(tx, userId, 'entry', input.id, 'upsert');
  return created;
}

/**
 * Create-or-update an entry of a locked diary (docs/SPEC.md Section 14.7). The content is stored
 * exactly as the client sealed it and the entry is LOCKED: no outbox event is written, so no
 * analysis, indexing or summary ever runs on it. It cannot move to another diary (scenario D7).
 */
export async function putLockedEntry(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  id: string,
  body: PutLockedEntryRequest,
  now: Date,
): Promise<EntryResponse> {
  const diary = await requireDiary(tx, body.diaryId);
  if (!diary.locked) throw new AppError('BAD_REQUEST', 'This diary is not locked');
  const sealed = Buffer.from(body.lockedContent, 'base64');

  const [created] = await tx
    .insert(entries)
    .values({
      id,
      userId,
      diaryId: body.diaryId,
      type: 'text',
      status: 'LOCKED',
      entryDate: body.entryDate,
      recordedAt: new Date(body.recordedAt),
      tzOffsetMinutes: body.tzOffsetMinutes,
      lockedContent: sealed,
      keyVersion: cipher.keyVersion,
    })
    .onConflictDoNothing({ target: entries.id })
    .returning();
  if (created) {
    await assertGuestMayAddEntry(tx, userId);
    assertEntryDateAllowed(body.entryDate, await userTimezone(tx, userId), now);
    await recordSyncChange(tx, userId, 'entry', id, 'upsert');
    return toEntryResponse(created, cipher);
  }

  const row = await requireEntryForUpdate(tx, id);
  if (row.status !== 'LOCKED' || row.diaryId !== body.diaryId) throw new AppError('DIARY_LOCKED');
  const unchanged = row.entryDate === body.entryDate && row.lockedContent?.equals(sealed) === true;
  if (unchanged) return toEntryResponse(row, cipher);
  if (body.version !== row.version) throw new VersionConflictError(row.version);
  if (body.entryDate !== row.entryDate) {
    assertEntryDateAllowed(body.entryDate, await userTimezone(tx, userId), now);
  }
  const [updated] = await tx
    .update(entries)
    .set({ entryDate: body.entryDate, lockedContent: sealed, version: row.version + 1 })
    .where(eq(entries.id, id))
    .returning();
  await recordSyncChange(tx, userId, 'entry', id, 'upsert');
  return toEntryResponse(updated as EntryRow, cipher);
}
