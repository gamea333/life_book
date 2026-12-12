import type { BackoffOptions } from 'bullmq';

/** BullMQ priorities: a lower number runs first. */
const PRIORITY = { high: 1, normal: 5, low: 10 } as const;

export interface QueueDefinition {
  /** Parallel jobs per worker process. */
  concurrency: number;
  /** Total tries, including the first. */
  attempts: number;
  backoff: BackoffOptions;
  priority: number;
}

/** Queues and their retry policy (docs/SPEC.md Section 13.2). */
export const QUEUES = {
  media: {
    concurrency: 1,
    attempts: 3,
    backoff: { type: 'exponential', delay: 30_000 },
    priority: PRIORITY.normal,
  },
  stt: {
    concurrency: 2,
    attempts: 5,
    backoff: { type: 'exponential', delay: 60_000 },
    priority: PRIORITY.normal,
  },
  ai: {
    concurrency: 2,
    attempts: 5,
    backoff: { type: 'exponential', delay: 30_000 },
    priority: PRIORITY.normal,
  },
  embed: {
    concurrency: 1,
    attempts: 3,
    backoff: { type: 'exponential', delay: 30_000 },
    priority: PRIORITY.normal,
  },
  rollup: {
    concurrency: 1,
    attempts: 5,
    backoff: { type: 'exponential', delay: 60_000 },
    priority: PRIORITY.low,
  },
  maintenance: {
    concurrency: 1,
    attempts: 3,
    backoff: { type: 'exponential', delay: 60_000 },
    priority: PRIORITY.low,
  },
  account: {
    concurrency: 1,
    attempts: 5,
    backoff: { type: 'exponential', delay: 60_000 },
    priority: PRIORITY.low,
  },
  notify: {
    concurrency: 2,
    attempts: 5,
    backoff: { type: 'exponential', delay: 10_000 },
    priority: PRIORITY.normal,
  },
} as const satisfies Record<string, QueueDefinition>;

export type QueueName = keyof typeof QUEUES;
export const QUEUE_NAMES = Object.keys(QUEUES) as QueueName[];

/** Finished jobs are kept briefly for inspection; failed jobs stay as the dead-letter set. */
export const REMOVE_ON_COMPLETE = { age: 24 * 3600, count: 1000 };
export const REMOVE_ON_FAIL = { age: 30 * 24 * 3600 };

/** Redis key prefix for every queue. */
export const QUEUE_PREFIX = 'lifebook';
