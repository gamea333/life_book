import type { CallContext } from '@lifebook/ai-gateway';
import { INSIGHT_FIELDS, type UserCipher } from '@lifebook/crypto';
import { schema, type Transaction } from '@lifebook/db';
import type { SummaryJobData } from '@lifebook/jobs';
import { insightEventSchema } from '@lifebook/shared';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { averageMood, dayFromSingleEntry, LOCAL_ROLLUP_VERSION } from './local-rollups';
import { dailySummaryPrompt, type DayItem } from './rollup-prompts';
import { SummaryJobProcessor, type BuiltSummary, type RollupSource } from './summary-job';

const { entries, entryInsights } = schema;

const eventsSchema = z.array(insightEventSchema);

type DayEntry = DayItem & { moodScore: number | null };

/**
 * `daily_rollup` (AI-2): one diary's day, from the insights of its entries (never transcripts).
 * A day with a single analysed entry is summarised from that insight with no AI call.
 */
export class DailyRollupProcessor extends SummaryJobProcessor<DayEntry[]> {
  readonly name = 'daily_rollup';
  protected readonly period = 'day';

  protected periodEnd(periodStart: string): string {
    return periodStart;
  }

  protected async load(
    tx: Transaction,
    cipher: UserCipher,
    data: SummaryJobData,
  ): Promise<RollupSource<DayEntry[]> | null> {
    const rows = await tx
      .select({
        entryId: entries.id,
        summaryEnc: entryInsights.summaryEnc,
        eventsEnc: entryInsights.eventsEnc,
        moodScore: entryInsights.moodScore,
        moodLabel: entryInsights.moodLabel,
        tags: entryInsights.tags,
        keyVersion: entryInsights.keyVersion,
      })
      .from(entries)
      .innerJoin(entryInsights, eq(entryInsights.entryId, entries.id))
      .where(
        and(
          eq(entries.diaryId, data.diaryId),
          eq(entries.entryDate, data.periodStart),
          isNull(entries.deletedAt),
          isNotNull(entryInsights.summaryEnc),
        ),
      )
      .orderBy(asc(entries.recordedAt), asc(entries.id));
    if (rows.length === 0) return null;

    const input = rows.map((row): DayEntry => {
      const decrypt = (field: keyof typeof INSIGHT_FIELDS, value: Buffer | null) =>
        value ? cipher.decrypt(INSIGHT_FIELDS[field], row.entryId, value, row.keyVersion) : null;
      const events = decrypt('events', row.eventsEnc);
      return {
        summary: decrypt('summary', row.summaryEnc) ?? '',
        events: events ? eventsSchema.parse(JSON.parse(events)).map((e) => e.description) : [],
        mood: row.moodLabel,
        moodScore: row.moodScore,
        tags: row.tags,
      };
    });
    return { input, sourceEntryIds: rows.map((row) => row.entryId) };
  }

  protected async build(items: DayEntry[], call: CallContext): Promise<BuiltSummary> {
    const [only] = items;
    if (only && items.length === 1) {
      return {
        content: dayFromSingleEntry(only),
        promptVersion: LOCAL_ROLLUP_VERSION,
        model: 'none',
      };
    }
    const { output, model } = await this.ai.gateway.runDetailed(
      dailySummaryPrompt,
      items.map(({ moodScore: _score, ...item }) => item),
      call,
    );
    return {
      content: {
        period: 'day',
        summary: output.summary,
        highlights: output.highlights,
        mood: averageMood(items.map((item) => item.moodScore)),
      },
      promptVersion: `${dailySummaryPrompt.id}@${dailySummaryPrompt.version}`,
      model,
    };
  }
}
