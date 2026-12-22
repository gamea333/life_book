import type { AiGateway } from '@lifebook/ai-gateway';
import { INSIGHT_FIELDS, type UserCipher } from '@lifebook/crypto';
import {
  appendOutboxEvent,
  schema,
  transitionEntry,
  withUser,
  type Database,
  type Transaction,
} from '@lifebook/db';
import {
  AppError,
  entryInsightSchema,
  type EntryInsightResponse,
  type EntryType,
  type PipelineStep,
  type ReanalyzeEntryResponse,
  type RetryEntryResponse,
} from '@lifebook/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { requireDiary } from '../diaries/diaries.service';
import { requireEntryForUpdate } from '../entries/entries.service';

const { diaries, entries, entryInsights, mediaAssets, transcripts } = schema;

type InsightRow = typeof entryInsights.$inferSelect;

function decryptInsight(row: InsightRow, cipher: UserCipher): EntryInsightResponse['insight'] {
  if (!row.summaryEnc || !row.eventsEnc || !row.entitiesEnc) return null;
  const open = (field: (typeof INSIGHT_FIELDS)[keyof typeof INSIGHT_FIELDS], value: Buffer) =>
    cipher.decrypt(field, row.entryId, value, row.keyVersion);
  // Authenticated encryption: this is exactly what the analysis job wrote.
  return entryInsightSchema.parse({
    summary: open(INSIGHT_FIELDS.summary, row.summaryEnc),
    events: JSON.parse(open(INSIGHT_FIELDS.events, row.eventsEnc)) as unknown,
    entities: JSON.parse(open(INSIGHT_FIELDS.entities, row.entitiesEnc)) as unknown,
    metrics: row.metricsEnc
      ? (JSON.parse(open(INSIGHT_FIELDS.metrics, row.metricsEnc)) as unknown)
      : null,
    tags: row.tags,
    mood:
      row.moodScore === null ? null : { score: row.moodScore, label: row.moodLabel ?? 'neutral' },
  });
}

/** An entry's insight (summary, events, mood, tags, people and places), decrypted. */
export async function getInsight(
  tx: Transaction,
  cipher: UserCipher,
  entryId: string,
): Promise<EntryInsightResponse> {
  const [found] = await tx
    .select({ deletedAt: entries.deletedAt, insight: entryInsights })
    .from(entries)
    .innerJoin(diaries, and(eq(diaries.id, entries.diaryId), isNull(diaries.deletedAt)))
    .leftJoin(entryInsights, eq(entryInsights.entryId, entries.id))
    .where(eq(entries.id, entryId));
  if (!found) throw new AppError('NOT_FOUND', 'Entry not found');
  if (found.deletedAt) throw new AppError('ENTRY_DELETED');
  const row = found.insight;
  return {
    entryId,
    insight: row ? decryptInsight(row, cipher) : null,
    stale: row?.stale ?? false,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

/** Where a failed entry picks up again, from the work it already has (docs/SPEC.md 13.1). */
async function resumePoint(
  tx: Transaction,
  entry: { id: string; failureCode: string | null },
): Promise<{
  step: PipelineStep;
  status: 'UPLOADED' | 'TRANSCRIBING' | 'ANALYZING' | 'EMBEDDING';
}> {
  const assets = await tx
    .select({ kind: mediaAssets.kind })
    .from(mediaAssets)
    .where(eq(mediaAssets.entryId, entry.id));
  const kinds = new Set(assets.map((a) => a.kind));
  const processed = kinds.has('audio_normalized') || kinds.has('audio_stt');
  if (!processed) {
    if (kinds.has('original_inbox')) return { step: 'process_media', status: 'UPLOADED' };
    throw new AppError('VALIDATION_FAILED', 'This file needs to be uploaded again');
  }
  const [transcript] = await tx
    .select({ entryId: transcripts.entryId })
    .from(transcripts)
    .where(eq(transcripts.entryId, entry.id));
  if (!transcript) return { step: 'transcribe', status: 'TRANSCRIBING' };
  if (entry.failureCode === 'INDEXING_FAILED') return { step: 'embed_entry', status: 'EMBEDDING' };
  return { step: 'analyze_entry', status: 'ANALYZING' };
}

/**
 * ENT-6: a failed voice or video entry resumes from its last finished step. Finished work
 * (processed media, transcript chunks) is kept, so a retry repeats only what failed.
 */
export async function retryEntry(tx: Transaction, entryId: string): Promise<RetryEntryResponse> {
  const entry = await requireEntryForUpdate(tx, entryId);
  if (entry.status !== 'FAILED') {
    throw new AppError('BAD_REQUEST', 'Only an entry whose processing failed can be retried');
  }
  const diary = await requireDiary(tx, entry.diaryId);
  if (diary.locked) throw new AppError('DIARY_LOCKED', 'This diary is locked');
  const { step, status } = await resumePoint(tx, entry);
  if (step !== 'process_media' && !diary.aiEnabled) {
    throw new AppError('AI_CONSENT_REQUIRED', 'AI is off for this diary');
  }
  await transitionEntry(tx, entry.id, status);
  await appendOutboxEvent(tx, {
    type: 'entry.retry_requested',
    entryId: entry.id,
    userId: entry.userId,
    step,
  });
  return { status: 'queued', step };
}

export interface ReanalyzeDeps {
  db: Database;
  gateway: AiGateway;
}

/** Entries analysed from what the user typed: text, and the caption of a photo. */
const isWritten = (entry: { type: EntryType }) => entry.type === 'text' || entry.type === 'image';

/** Throws unless the entry can be analysed again now. */
async function assertReanalyzable(tx: Transaction, entryId: string) {
  const entry = await requireEntryForUpdate(tx, entryId);
  const diary = await requireDiary(tx, entry.diaryId);
  if (diary.locked) throw new AppError('DIARY_LOCKED', 'This diary is locked');
  if (!diary.aiEnabled) throw new AppError('AI_CONSENT_REQUIRED', 'AI is off for this diary');
  if (isWritten(entry)) {
    if (!entry.contentEnc || !entry.wordCount) {
      throw new AppError('VALIDATION_FAILED', 'This entry has no text to analyse');
    }
    return entry;
  }
  if (entry.status === 'FAILED') {
    throw new AppError('BAD_REQUEST', 'Processing failed; retry the entry instead');
  }
  if (entry.status !== 'READY') {
    throw new AppError('BAD_REQUEST', 'This entry is still being processed');
  }
  const [transcript] = await tx
    .select({ entryId: transcripts.entryId })
    .from(transcripts)
    .where(eq(transcripts.entryId, entry.id));
  if (!transcript)
    throw new AppError('VALIDATION_FAILED', 'This recording has no speech to analyse');
  return entry;
}

/**
 * ENT-7: analyse an entry again, for example after correcting its transcript. Charges the daily
 * `reanalyze` quota (refunded if queuing fails). A voice or video entry shows ANALYZING until the
 * fresh insight is saved; a text or photo entry stays READY with its insight marked stale.
 */
export async function reanalyzeEntry(
  deps: ReanalyzeDeps,
  userId: string,
  entryId: string,
): Promise<ReanalyzeEntryResponse> {
  await withUser(deps.db, userId, (tx) => assertReanalyzable(tx, entryId));

  await deps.gateway.quotas.consume(userId, 'reanalyze');
  try {
    await withUser(deps.db, userId, async (tx) => {
      const entry = await assertReanalyzable(tx, entryId);
      // A stale insight is analysed even when the text is unchanged.
      await tx.update(entryInsights).set({ stale: true }).where(eq(entryInsights.entryId, entryId));
      if (!isWritten(entry)) await transitionEntry(tx, entryId, 'ANALYZING');
      await appendOutboxEvent(tx, { type: 'entry.reanalyze_requested', entryId, userId });
    });
  } catch (error) {
    await deps.gateway.quotas.refund(userId, 'reanalyze');
    throw error;
  }

  const quota = await deps.gateway.quotas.snapshot(userId);
  const line = quota.quotas.find((l) => l.action === 'reanalyze');
  return { status: 'queued', remaining: line?.remaining ?? 0 };
}
