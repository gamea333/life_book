import type { JobQueues, SystemJobName } from '@lifebook/jobs';

type Schedule = { job: SystemJobName } & ({ everyMs: number } | { cron: string });

/** Repeating jobs (docs/SPEC.md Section 13.3). Cron times are UTC. */
export const SCHEDULES: Schedule[] = [
  { job: 'reap_stuck', everyMs: 10 * 60_000 },
  { job: 'expire_uploads', everyMs: 60 * 60_000 },
  { job: 'expire_exports', everyMs: 60 * 60_000 },
  { job: 'expire_demos', everyMs: 60 * 60_000 },
  { job: 'purge_deleted', cron: '30 3 * * *' },
  // Daily and weekly summaries fall due at each user's local 02:00 / Monday 03:00.
  { job: 'schedule_rollups', everyMs: 15 * 60_000 },
];

/** Creates or updates the schedules; safe to run on every worker start. */
export async function upsertSchedules(queues: JobQueues): Promise<void> {
  for (const schedule of SCHEDULES) {
    await queues
      .queueFor(schedule.job)
      .upsertJobScheduler(
        schedule.job,
        'everyMs' in schedule ? { every: schedule.everyMs } : { pattern: schedule.cron, tz: 'UTC' },
        { name: schedule.job, data: {} },
      );
  }
}
