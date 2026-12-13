import { randomUUID } from 'node:crypto';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jobId } from './job-names';
import { JobQueues } from './job-queues';
import { QUEUE_PREFIX } from './queues';
import { startTestRedis, type TestRedis } from './testing';

let redis: TestRedis;
let producer: Redis;
let queues: JobQueues;

beforeAll(async () => {
  redis = await startTestRedis();
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  queues = new JobQueues(producer);
}, 120_000);

afterAll(async () => {
  await queues.close();
  producer.disconnect();
  await redis.stop();
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('debounced jobs', () => {
  it('runs one job for a burst of saves, after the typing pauses', async () => {
    const entryId = randomUUID();
    const userId = randomUUID();
    const delayMs = 400;
    const runs: { at: number; data: unknown }[] = [];
    const connection = new Redis(redis.url, { maxRetriesPerRequest: null });
    const worker = new Worker(
      'ai',
      (job) => {
        runs.push({ at: Date.now(), data: job.data });
        return Promise.resolve();
      },
      { connection, prefix: QUEUE_PREFIX },
    );

    // Ten saves, 100 ms apart: each one pushes the pending job back.
    let lastSave = 0;
    for (let save = 0; save < 10; save += 1) {
      await queues.enqueue({
        name: 'analyze_entry',
        id: jobId('analyze_entry', entryId, 'edit', save),
        data: { entryId, userId },
        debounce: { key: jobId('analyze_entry', entryId, 'debounce'), delayMs },
      });
      lastSave = Date.now();
      await sleep(100);
    }
    await expect.poll(() => runs.length, { timeout: 5_000 }).toBe(1);
    await sleep(delayMs * 2);

    expect(runs).toHaveLength(1);
    expect(runs[0]?.at).toBeGreaterThanOrEqual(lastSave + delayMs - 50);
    await worker.close();
    connection.disconnect();
  });
});
