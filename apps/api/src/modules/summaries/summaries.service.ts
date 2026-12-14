import type { AiGateway } from '@lifebook/ai-gateway';
import { SUMMARY_FIELDS, type UserCipher } from '@lifebook/crypto';
import {
  appendOutboxEvent,
  markDailySummariesStale,
  schema,
  withUser,
  type Database,
  type Transaction,
} from '@lifebook/db';
import {
  addDays,
  AppError,
  summaryContentSchema,
  type RegenerateSummaryRequest,
  type RegenerateSummaryResponse,
  type SummaryListQuery,
  type SummaryListResponse,
  type SummaryResponse,
} from '@lifebook/shared';
import { and, asc, between, eq, isNotNull, isNull } from 'drizzle-orm';
import { requireDiary } from '../diaries/diaries.service';

const { entries, entryInsights, summaries } = schema;

type SummaryRow = typeof summaries.$inferSelect;

export function toSummaryResponse(row: SummaryRow, cipher: UserCipher): SummaryResponse {
  const content =
    row.contentEnc && row.keyVersion !== null
      ? summaryContentSchema.parse(
          JSON.parse(
            cipher.decrypt(SUMMARY_FIELDS.content, row.id, row.contentEnc, row.keyVersion),
          ),
        )
      : null;
  return {
    id: row.id,
    // Listed per diary: all-diaries summaries are not served here.
    diaryId: row.diaryId ?? '',
    period: row.period === 'week' ? 'week' : 'day',
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    content,
    stale: row.stale,
    generatedAt: row.generatedAt?.toISOString() ?? null,
  };
}

/** A diary's daily or weekly summaries whose period starts in the range, oldest first. */
export async function listSummaries(
  tx: Transaction,
  cipher: UserCipher,
  { diaryId, period, from, to }: SummaryListQuery,
): Promise<SummaryListResponse> {
  await requireDiary(tx, diaryId);
  const rows = await tx
    .select()
    .from(summaries)
    .where(
      and(
        eq(summaries.diaryId, diaryId),
        eq(summaries.period, period),
        between(summaries.periodStart, from, to),
      ),
    )
    .orderBy(asc(summaries.periodStart));
  return { items: rows.map((row) => toSummaryResponse(row, cipher)) };
}

export interface RegenerateDeps {
  db: Database;
  gateway: Pick<AiGateway, 'quotas'>;
}

/** Whether there is anything to summarise: analysed entries for a day, daily summaries for a week. */
async function hasSource(tx: Transaction, body: RegenerateSummaryRequest): Promise<boolean> {
  if (body.period === 'day') {
    const [row] = await tx
      .select({ id: entries.id })
      .from(entries)
      .innerJoin(entryInsights, eq(entryInsights.entryId, entries.id))
      .where(
        and(
          eq(entries.diaryId, body.diaryId),
          eq(entries.entryDate, body.periodStart),
          isNull(entries.deletedAt),
          isNotNull(entryInsights.summaryEnc),
        ),
      )
      .limit(1);
    return row !== undefined;
  }
  const [row] = await tx
    .select({ id: summaries.id })
    .from(summaries)
    .where(
      and(
        eq(summaries.diaryId, body.diaryId),
        eq(summaries.period, 'day'),
        between(summaries.periodStart, body.periodStart, addDays(body.periodStart, 6)),
        eq(summaries.stale, false),
        isNotNull(summaries.contentEnc),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * AI-7: rebuilds one summary now instead of at night. Charged to the user's daily
 * `regenerate_summary` quota up front and refunded if the request is not accepted.
 */
export async function regenerateSummary(
  deps: RegenerateDeps,
  userId: string,
  body: RegenerateSummaryRequest,
): Promise<RegenerateSummaryResponse> {
  await withUser(deps.db, userId, async (tx) => {
    const diary = await requireDiary(tx, body.diaryId);
    if (diary.locked) throw new AppError('DIARY_LOCKED', 'This diary is locked');
    if (!diary.aiEnabled) throw new AppError('AI_CONSENT_REQUIRED', 'AI is off for this diary');
    if (!(await hasSource(tx, body))) {
      throw new AppError('VALIDATION_FAILED', 'Nothing to summarise for this period yet');
    }
  });

  await deps.gateway.quotas.consume(userId, 'regenerate_summary');
  try {
    await withUser(deps.db, userId, async (tx) => {
      const periodEnd = body.period === 'day' ? body.periodStart : addDays(body.periodStart, 6);
      await tx
        .insert(summaries)
        .values({
          userId,
          diaryId: body.diaryId,
          period: body.period,
          periodStart: body.periodStart,
          periodEnd,
          stale: true,
        })
        .onConflictDoUpdate({
          target: [summaries.userId, summaries.diaryId, summaries.period, summaries.periodStart],
          set: { stale: true, updatedAt: new Date() },
        });
      // A new daily summary also changes its week.
      if (body.period === 'day') {
        await markDailySummariesStale(tx, [{ diaryId: body.diaryId, date: body.periodStart }]);
      }
      await appendOutboxEvent(tx, {
        type: 'summary.regenerate_requested',
        userId,
        diaryId: body.diaryId,
        period: body.period,
        periodStart: body.periodStart,
      });
    });
  } catch (error) {
    await deps.gateway.quotas.refund(userId, 'regenerate_summary');
    throw error;
  }

  const quota = await deps.gateway.quotas.snapshot(userId);
  const line = quota.quotas.find((l) => l.action === 'regenerate_summary');
  return { status: 'queued', remaining: line?.remaining ?? 0 };
}
