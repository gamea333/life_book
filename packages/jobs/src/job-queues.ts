import { context, propagation } from '@opentelemetry/api';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  JOB_QUEUES,
  type AccountJobData,
  type AccountJobName,
  type EntryJobData,
  type EntryJobName,
  type JobName,
  type NotifyJobData,
  type NotifyJobName,
  type SummaryJobData,
  type SummaryJobName,
  type SystemJobData,
  type SystemJobName,
} from './job-names';
import {
  QUEUE_PREFIX,
  QUEUES,
  REMOVE_ON_COMPLETE,
  REMOVE_ON_FAIL,
  type QueueDefinition,
  type QueueName,
} from './queues';

/** Per-queue changes to the retry policy (tests use short backoffs). */
export type QueueOverrides = Partial<Record<QueueName, Partial<QueueDefinition>>>;

/**
 * Debounce: while a job with this `key` is still delayed, adding another pushes it back to
 * `delayMs` from now instead of queueing a second one. If it is already running, one follow-up
 * job is kept (with the latest data) and runs after it.
 */
export interface Debounce {
  key: string;
  delayMs: number;
}

export type JobRequest =
  | { name: EntryJobName; id: string; data: EntryJobData; delayMs?: number; debounce?: Debounce }
  | { name: SummaryJobName; id: string; data: SummaryJobData; delayMs?: number; debounce?: never }
  | { name: AccountJobName; id: string; data: AccountJobData; delayMs?: number; debounce?: never }
  | { name: NotifyJobName; id: string; data: NotifyJobData; delayMs?: number; debounce?: never }
  | { name: SystemJobName; id: string; data: SystemJobData; delayMs?: number; debounce?: never };

/** Adds the current trace context to job data so the worker continues the same trace. */
export function withTraceContext<T extends { traceparent?: string | undefined }>(data: T): T {
  const carrier: { traceparent?: string } = {};
  propagation.inject(context.active(), carrier);
  return carrier.traceparent ? { ...data, traceparent: carrier.traceparent } : data;
}

/**
 * Producer side of the queues. Give it a Redis connection that fails fast when Redis is down
 * (`enableOfflineQueue: false`) so callers such as the outbox relay find out instead of waiting.
 */
export class JobQueues {
  private readonly queues = new Map<QueueName, Queue>();

  constructor(
    private readonly connection: Redis,
    private readonly overrides: QueueOverrides = {},
  ) {}

  queue(name: QueueName): Queue {
    let queue = this.queues.get(name);
    if (!queue) {
      const { attempts, backoff, priority } = { ...QUEUES[name], ...this.overrides[name] };
      queue = new Queue(name, {
        connection: this.connection,
        prefix: QUEUE_PREFIX,
        defaultJobOptions: {
          attempts,
          backoff,
          priority,
          removeOnComplete: REMOVE_ON_COMPLETE,
          removeOnFail: REMOVE_ON_FAIL,
        },
      });
      this.queues.set(name, queue);
    }
    return queue;
  }

  queueFor(job: JobName): Queue {
    return this.queue(JOB_QUEUES[job]);
  }

  /** Enqueues a job; a job with the same id already in the queue makes this a no-op. */
  async enqueue(job: JobRequest): Promise<void> {
    await this.queueFor(job.name).add(job.name, withTraceContext(job.data), {
      jobId: job.id,
      ...(job.delayMs !== undefined && { delay: job.delayMs }),
      ...(job.debounce && {
        delay: job.debounce.delayMs,
        deduplication: { id: job.debounce.key, reschedule: true, keepLastIfActive: true },
      }),
    });
  }

  /** Entries that already have a job of this kind waiting, delayed or running. */
  async pendingEntryIds(job: EntryJobName): Promise<Set<string>> {
    const jobs = await this.queueFor(job).getJobs([
      'waiting',
      'prioritized',
      'delayed',
      'active',
      'waiting-children',
    ]);
    return new Set(jobs.filter((j) => j.name === job).map((j) => (j.data as EntryJobData).entryId));
  }

  async close(): Promise<void> {
    await Promise.all([...this.queues.values()].map((queue) => queue.close()));
    this.queues.clear();
  }
}
