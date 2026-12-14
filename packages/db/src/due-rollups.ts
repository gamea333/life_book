import { sql } from 'drizzle-orm';
import type { Database } from './client';

export interface DueRollup {
  userId: string;
  diaryId: string;
  period: 'day' | 'week';
  periodStart: string;
  /** Latest change to what the summary is built from; part of the job id. */
  changedAt: Date;
}

/**
 * Daily and weekly summaries due at `now` in each user's local time (migration 0009). Uses a
 * SECURITY DEFINER function because the scheduler cannot see other users' rows under RLS.
 */
export async function dueRollups(
  db: Database,
  now: Date,
  lookbackDays: number,
): Promise<DueRollup[]> {
  const { rows } = await db.execute<{
    user_id: string;
    diary_id: string;
    period: 'day' | 'week';
    period_start: string;
    changed_at: string | Date;
  }>(sql`SELECT user_id, diary_id, period, period_start::text AS period_start, changed_at
        FROM due_rollups(${now}, ${lookbackDays})`);
  return rows.map((row) => ({
    userId: row.user_id,
    diaryId: row.diary_id,
    period: row.period,
    periodStart: row.period_start,
    changedAt: new Date(row.changed_at),
  }));
}
