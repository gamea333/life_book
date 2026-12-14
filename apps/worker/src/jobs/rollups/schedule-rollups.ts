import { dueRollups, type Database } from '@lifebook/db';
import { jobId, type JobRequest } from '@lifebook/jobs';
import { SystemJobProcessor, type ProcessorDeps } from '../../runtime/job-processor';

/** Only this many past days are summarised automatically; older ones on request (AI-7). */
export const ROLLUP_LOOKBACK_DAYS = 14;

export interface RollupQueues {
  enqueue(job: JobRequest): Promise<void>;
}

/**
 * Body of `schedule_rollups` (every 15 minutes, docs/SPEC.md Section 9.5): enqueues the daily
 * and weekly summaries that are due in each user's local time. The job id includes the time of
 * the latest change, so a sweep that finds the same work again enqueues nothing new.
 */
export async function scheduleRollups(
  db: Database,
  queues: RollupQueues,
  { now = new Date(), lookbackDays = ROLLUP_LOOKBACK_DAYS } = {},
): Promise<{ daily: number; weekly: number }> {
  const due = await dueRollups(db, now, lookbackDays);
  const result = { daily: 0, weekly: 0 };
  for (const rollup of due) {
    const name = rollup.period === 'day' ? 'daily_rollup' : 'weekly_rollup';
    await queues.enqueue({
      name,
      id: jobId(name, rollup.diaryId, rollup.periodStart, rollup.changedAt.getTime()),
      data: { userId: rollup.userId, diaryId: rollup.diaryId, periodStart: rollup.periodStart },
    });
    result[rollup.period === 'day' ? 'daily' : 'weekly'] += 1;
  }
  return result;
}

export class ScheduleRollupsProcessor extends SystemJobProcessor {
  readonly name = 'schedule_rollups';

  constructor(
    deps: ProcessorDeps,
    private readonly queues: RollupQueues,
  ) {
    super(deps);
  }

  protected async sweep() {
    return scheduleRollups(this.deps.db, this.queues);
  }
}
