import { JOB_QUEUES, QUEUE_PREFIX, QUEUES, type JobName, type QueueName } from '@lifebook/jobs';
import type { Logger } from '@lifebook/observability';
import { UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { JobProcessor } from './job-processor';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- processors differ only in their payload type
type AnyProcessor = JobProcessor<any>;

export interface QueueWorkers {
  workers: Worker[];
  close: () => Promise<void>;
}

/**
 * Starts one BullMQ worker per queue that has processors, with the queue's concurrency
 * (docs/SPEC.md Section 13.2). The connection must use `maxRetriesPerRequest: null`.
 */
export function startQueueWorkers(
  connection: Redis,
  processors: AnyProcessor[],
  logger: Logger,
): QueueWorkers {
  const byQueue = new Map<QueueName, Map<JobName, AnyProcessor>>();
  for (const processor of processors) {
    const queue = JOB_QUEUES[processor.name];
    const named = byQueue.get(queue) ?? new Map<JobName, AnyProcessor>();
    named.set(processor.name, processor);
    byQueue.set(queue, named);
  }

  const workers = [...byQueue].map(([queue, named]) => {
    const worker = new Worker(
      queue,
      async (job, token) => {
        const processor = named.get(job.name as JobName);
        if (!processor) throw new UnrecoverableError(`No processor for job ${job.name}`);
        return processor.run(job, token);
      },
      { connection, prefix: QUEUE_PREFIX, concurrency: QUEUES[queue].concurrency },
    );
    worker.on('error', (err) => {
      logger.warn({ err, queue }, 'queue worker error');
    });
    return worker;
  });

  return {
    workers,
    close: async () => {
      await Promise.all(workers.map((worker) => worker.close()));
    },
  };
}
