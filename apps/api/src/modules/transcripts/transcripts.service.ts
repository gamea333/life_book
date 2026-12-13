import { TRANSCRIPT_FIELDS, type UserCipher } from '@lifebook/crypto';
import { recordSyncChange, schema, type Transaction } from '@lifebook/db';
import {
  AppError,
  transcriptSegmentSchema,
  type TranscriptResponse,
  type UpdateTranscriptRequest,
} from '@lifebook/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

const { diaries, entries, entryInsights, transcripts } = schema;
type TranscriptRow = typeof transcripts.$inferSelect;

const segmentsSchema = z.array(transcriptSegmentSchema);

function toResponse(row: TranscriptRow, cipher: UserCipher): TranscriptResponse {
  const segments = cipher.decrypt(
    TRANSCRIPT_FIELDS.segments,
    row.entryId,
    row.segmentsEnc,
    row.keyVersion,
  );
  return {
    entryId: row.entryId,
    language: row.language,
    text: cipher.decrypt(TRANSCRIPT_FIELDS.text, row.entryId, row.textEnc, row.keyVersion),
    // Authenticated encryption: this is exactly what the worker or an earlier edit wrote.
    segments: segmentsSchema.parse(JSON.parse(segments)),
    editedByUser: row.editedByUser,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 404 unless the entry is visible to the user; 410 once it is deleted. */
async function requireEntry(tx: Transaction, entryId: string, lock: boolean) {
  const query = tx
    .select({ id: entries.id, userId: entries.userId, deletedAt: entries.deletedAt })
    .from(entries)
    .innerJoin(diaries, and(eq(diaries.id, entries.diaryId), isNull(diaries.deletedAt)))
    .where(eq(entries.id, entryId));
  const [entry] = lock ? await query.for('update', { of: entries }) : await query;
  if (!entry) throw new AppError('NOT_FOUND', 'Entry not found');
  if (entry.deletedAt) throw new AppError('ENTRY_DELETED');
  return entry;
}

const noTranscript = () => new AppError('NOT_FOUND', 'This entry has no transcript yet');

export async function getTranscript(
  tx: Transaction,
  cipher: UserCipher,
  entryId: string,
): Promise<TranscriptResponse> {
  await requireEntry(tx, entryId, false);
  const [row] = await tx.select().from(transcripts).where(eq(transcripts.entryId, entryId));
  if (!row) throw noTranscript();
  return toResponse(row, cipher);
}

/**
 * Manual corrections (ENT-8, scenario I7): replaces the segments, re-encrypts, and marks the
 * entry's insight stale so it can be re-analysed on request. Offline clients see the change
 * through the sync feed.
 */
export async function updateTranscript(
  tx: Transaction,
  cipher: UserCipher,
  entryId: string,
  body: UpdateTranscriptRequest,
): Promise<TranscriptResponse> {
  const entry = await requireEntry(tx, entryId, true);
  const [existing] = await tx
    .select({ entryId: transcripts.entryId })
    .from(transcripts)
    .where(eq(transcripts.entryId, entryId));
  if (!existing) throw noTranscript();

  const segments = body.segments
    .map((s) => ({ ...s, text: s.text.trim() }))
    .filter((s) => s.text.length > 0);
  const text = segments.map((s) => s.text).join(' ');
  const [row] = await tx
    .update(transcripts)
    .set({
      textEnc: cipher.encrypt(TRANSCRIPT_FIELDS.text, entryId, text),
      segmentsEnc: cipher.encrypt(TRANSCRIPT_FIELDS.segments, entryId, JSON.stringify(segments)),
      keyVersion: cipher.keyVersion,
      editedByUser: true,
      updatedAt: new Date(),
    })
    .where(eq(transcripts.entryId, entryId))
    .returning();
  if (!row) throw noTranscript();

  await tx.update(entryInsights).set({ stale: true }).where(eq(entryInsights.entryId, entryId));
  await recordSyncChange(tx, entry.userId, 'entry', entryId, 'upsert');
  return toResponse(row, cipher);
}
