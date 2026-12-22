import { serverEventSchema } from '@lifebook/shared';
import { z } from 'zod';
import type { QueueName } from './queues';

/** Which queue each job runs on (docs/SPEC.md Section 13.2). */
export const JOB_QUEUES = {
  process_media: 'media',
  transcribe: 'stt',
  analyze_entry: 'ai',
  embed_entry: 'embed',
  purge_deleted: 'maintenance',
  expire_uploads: 'maintenance',
  reap_stuck: 'maintenance',
  schedule_rollups: 'maintenance',
  daily_rollup: 'rollup',
  weekly_rollup: 'rollup',
  expire_exports: 'maintenance',
  expire_demos: 'maintenance',
  export_account: 'account',
  delete_account: 'account',
  send_push: 'notify',
} as const satisfies Record<string, QueueName>;

export type JobName = keyof typeof JOB_QUEUES;

/** Jobs that work on one entry of one user. */
export const ENTRY_JOBS = ['process_media', 'transcribe', 'analyze_entry', 'embed_entry'] as const;
export type EntryJobName = (typeof ENTRY_JOBS)[number];

/** Jobs that build one summary of one user (docs/SPEC.md Section 9.5). */
export const SUMMARY_JOBS = ['daily_rollup', 'weekly_rollup'] as const;
export type SummaryJobName = (typeof SUMMARY_JOBS)[number];

/** Jobs that act on one whole account (docs/SPEC.md PRIV-2, PRIV-3). */
export const ACCOUNT_JOBS = ['export_account', 'delete_account'] as const;
export type AccountJobName = (typeof ACCOUNT_JOBS)[number];

/** Jobs that notify one user's phones. */
export const NOTIFY_JOBS = ['send_push'] as const;
export type NotifyJobName = (typeof NOTIFY_JOBS)[number];

/** Jobs that sweep across users on a schedule. */
export type SystemJobName = Exclude<
  JobName,
  EntryJobName | SummaryJobName | AccountJobName | NotifyJobName
>;

/** W3C trace context carried from the code that caused the job (not content). */
const traceSchema = { traceparent: z.string().max(128).optional() };

/** Job payloads carry ids only (docs/SPEC.md Section 13.3). */
export const entryJobDataSchema = z.object({
  entryId: z.uuid(),
  userId: z.uuid(),
  ...traceSchema,
});
export type EntryJobData = z.infer<typeof entryJobDataSchema>;

export const summaryJobDataSchema = z.object({
  userId: z.uuid(),
  diaryId: z.uuid(),
  /** Local date the period starts on: the day, or the Monday of the week. */
  periodStart: z.iso.date(),
  ...traceSchema,
});
export type SummaryJobData = z.infer<typeof summaryJobDataSchema>;

export const accountJobDataSchema = z.object({
  userId: z.uuid(),
  /** `export_account` only: the `exports` row to fill. */
  exportId: z.uuid().optional(),
  ...traceSchema,
});
export type AccountJobData = z.infer<typeof accountJobDataSchema>;

export const notifyJobDataSchema = z.object({
  userId: z.uuid(),
  /** What happened: ids and statuses only. The phone shows a fixed text for each type. */
  event: serverEventSchema,
  ...traceSchema,
});
export type NotifyJobData = z.infer<typeof notifyJobDataSchema>;

export const systemJobDataSchema = z.object(traceSchema);
export type SystemJobData = z.infer<typeof systemJobDataSchema>;

export function isEntryJob(name: JobName): name is EntryJobName {
  return (ENTRY_JOBS as readonly string[]).includes(name);
}

/**
 * A deterministic job id: adding a job whose id already exists in the queue is a no-op, so an
 * event relayed twice enqueues once. BullMQ forbids ':' in custom ids.
 */
export function jobId(name: JobName, ...parts: (string | number)[]): string {
  return [name, ...parts].join('.');
}
