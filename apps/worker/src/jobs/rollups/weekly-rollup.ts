import type { CallContext } from '@lifebook/ai-gateway';
import { SUMMARY_FIELDS, type UserCipher } from '@lifebook/crypto';
import { schema, type Transaction } from '@lifebook/db';
import type { SummaryJobData } from '@lifebook/jobs';
import { addDays, dailySummaryContentSchema, type DailySummaryContent } from '@lifebook/shared';
import { and, asc, between, eq, isNotNull } from 'drizzle-orm';
import { averageMood, LOCAL_ROLLUP_VERSION, moodTrend, weekFromSingleDay } from './local-rollups';
import { weeklySummaryPrompt, type WeekDay } from './rollup-prompts';
import { SummaryJobProcessor, type BuiltSummary, type RollupSource } from './summary-job';

const { summaries } = schema;

type Day = DailySummaryContent & { date: string };

/**
 * `weekly_rollup` (AI-3): one diary's Monday–Sunday week, built only from its fresh daily
 * summaries, never from entries. A week with a single summarised day needs no AI call.
 */
export class WeeklyRollupProcessor extends SummaryJobProcessor<Day[]> {
  readonly name = 'weekly_rollup';
  protected readonly period = 'week';

  protected periodEnd(periodStart: string): string {
    return addDays(periodStart, 6);
  }

  protected async load(
    tx: Transaction,
    cipher: UserCipher,
    data: SummaryJobData,
  ): Promise<RollupSource<Day[]> | null> {
    const rows = await tx
      .select()
      .from(summaries)
      .where(
        and(
          eq(summaries.diaryId, data.diaryId),
          eq(summaries.period, 'day'),
          between(summaries.periodStart, data.periodStart, this.periodEnd(data.periodStart)),
          eq(summaries.stale, false),
          isNotNull(summaries.contentEnc),
        ),
      )
      .orderBy(asc(summaries.periodStart));
    const days = rows.flatMap((row): Day[] => {
      if (!row.contentEnc || row.keyVersion === null) return [];
      const json = cipher.decrypt(SUMMARY_FIELDS.content, row.id, row.contentEnc, row.keyVersion);
      return [{ ...dailySummaryContentSchema.parse(JSON.parse(json)), date: row.periodStart }];
    });
    if (days.length === 0) return null;
    return { input: days, sourceEntryIds: [...new Set(rows.flatMap((r) => r.sourceEntryIds))] };
  }

  protected async build(days: Day[], call: CallContext): Promise<BuiltSummary> {
    const [only] = days;
    if (only && days.length === 1) {
      return {
        content: weekFromSingleDay(only),
        promptVersion: LOCAL_ROLLUP_VERSION,
        model: 'none',
      };
    }
    const input: WeekDay[] = days.map((d) => ({
      date: d.date,
      summary: d.summary,
      highlights: d.highlights,
    }));
    const { output, model } = await this.ai.gateway.runDetailed(weeklySummaryPrompt, input, call);
    const moods = days.map((d) => d.mood);
    return {
      content: {
        period: 'week',
        ...output,
        mood: averageMood(moods),
        moodTrend: moodTrend(moods),
      },
      promptVersion: `${weeklySummaryPrompt.id}@${weeklySummaryPrompt.version}`,
      model,
    };
  }
}
