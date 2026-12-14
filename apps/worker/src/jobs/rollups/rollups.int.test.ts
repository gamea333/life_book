import { randomUUID } from 'node:crypto';
import { createGateway, type AiGateway } from '@lifebook/ai-gateway';
import {
  generateKey,
  INSIGHT_FIELDS,
  KeyService,
  Keyring,
  SUMMARY_FIELDS,
  UserCipher,
} from '@lifebook/crypto';
import {
  createDatabase,
  createUserKeyLoader,
  markDailySummariesStale,
  schema,
  withUser,
  type DatabaseConnection,
} from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { JobQueues, type JobRequest } from '@lifebook/jobs';
import { startTestRedis, type TestRedis } from '@lifebook/jobs/testing';
import { createLogger } from '@lifebook/observability';
import { summaryContentSchema, type DailySummaryContent } from '@lifebook/shared';
import { and, eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startQueueWorkers, type QueueWorkers } from '../../runtime/queue-workers';
import { DailyRollupProcessor } from './daily-rollup';
import type { WeekDay } from './rollup-prompts';
import { scheduleRollups } from './schedule-rollups';
import { WeeklyRollupProcessor } from './weekly-rollup';

const { diaries, entries, entryInsights, jobsLog, outbox, summaries, userKeys, users } = schema;

let database: TestDatabase;
let redis: TestRedis;
let owner: DatabaseConnection;
let app: DatabaseConnection;
let producer: Redis;
let queues: JobQueues;
let keyService: KeyService;
let gateway: AiGateway;
let workers: QueueWorkers | undefined;
let workerRedis: Redis | undefined;
/** Prompt ids and inputs sent to the gateway, in order. */
let calls: { prompt: string; input: unknown }[] = [];

const TEXT_MODELS = ['gemini_lite', 'groq_llm', 'local_llm'];

beforeAll(async () => {
  [database, redis] = await Promise.all([startTestDatabase(), startTestRedis()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  queues = new JobQueues(producer, { rollup: { attempts: 1 } });
  keyService = new KeyService({
    keyring: new Keyring(new Map([[1, generateKey()]]), 1),
    loadUserKey: createUserKeyLoader(app.db),
  });
  gateway = createGateway({ redis: producer, db: app.db, env: {} });

  const logger = createLogger({ service: 'worker-test', level: 'silent' });
  const ai = {
    keys: keyService,
    gateway: {
      runDetailed: ((prompt, input, ctx) => {
        calls.push({ prompt: prompt.id, input });
        return gateway.runDetailed(prompt, input, ctx);
      }) as AiGateway['runDetailed'],
    },
  };
  workerRedis = new Redis(redis.url, { maxRetriesPerRequest: null });
  workers = startQueueWorkers(
    workerRedis,
    [
      new DailyRollupProcessor({ db: app.db, logger }, ai),
      new WeeklyRollupProcessor({ db: app.db, logger }, ai),
    ],
    logger,
  );
}, 240_000);

afterEach(async () => {
  calls = [];
  for (const id of TEXT_MODELS) gateway.control(id).heal();
  const aiKeys = await producer.keys('ai:*');
  if (aiKeys.length > 0) await producer.del(...aiKeys);
});

afterAll(async () => {
  await workers?.close();
  workerRedis?.disconnect();
  await queues.close();
  producer.disconnect();
  await Promise.all([owner.close(), app.close()]);
  await Promise.all([database.stop(), redis.stop()]);
});

async function newUser(timezone = 'UTC') {
  const fixture = await insertTestEntry(owner.db, { status: 'READY' });
  const { userId, diaryId } = fixture;
  await owner.db.delete(entries).where(eq(entries.id, fixture.entryId));
  const { stored } = keyService.createUserKey(userId);
  await owner.db.insert(userKeys).values({ userId, ...stored });
  await owner.db.update(users).set({ aiConsent: true, timezone }).where(eq(users.id, userId));
  const cipher = new UserCipher(userId, await keyService.getUserKeys(userId));
  return { userId, diaryId, cipher };
}
type User = Awaited<ReturnType<typeof newUser>>;

/** An analysed text entry, last changed at `changedAt`. */
async function analysedEntry(
  user: User,
  date: string,
  { summary = `Summary of ${date}.`, mood = 1, changedAt = new Date(`${date}T10:00:00Z`) } = {},
) {
  const id = randomUUID();
  await owner.db.insert(entries).values({
    id,
    userId: user.userId,
    diaryId: user.diaryId,
    type: 'text',
    status: 'READY',
    entryDate: date,
    recordedAt: changedAt,
    tzOffsetMinutes: 0,
    keyVersion: 1,
    updatedAt: changedAt,
  });
  await owner.db.insert(entryInsights).values({
    entryId: id,
    userId: user.userId,
    summaryEnc: user.cipher.encrypt(INSIGHT_FIELDS.summary, id, summary),
    eventsEnc: user.cipher.encrypt(
      INSIGHT_FIELDS.events,
      id,
      JSON.stringify([{ time: null, description: `Event on ${date}` }]),
    ),
    moodScore: mood,
    moodLabel: 'content',
    tags: ['daily-life'],
    keyVersion: 1,
    updatedAt: changedAt,
  });
  return id;
}

/** A queue stand-in that records what the sweep would enqueue. */
function recorder() {
  const jobs: JobRequest[] = [];
  return { jobs, enqueue: (job: JobRequest) => Promise.resolve(void jobs.push(job)) };
}

async function sweep(now: string) {
  const q = recorder();
  await scheduleRollups(app.db, q, { now: new Date(now) });
  return q.jobs;
}

const forUser = (jobs: JobRequest[], user: User) =>
  jobs
    .filter((job) => 'userId' in job.data && job.data.userId === user.userId)
    .map((job) => `${job.name} ${'periodStart' in job.data ? job.data.periodStart : ''}`);

const summaryRow = async (user: User, period: 'day' | 'week', periodStart: string) =>
  (
    await owner.db
      .select()
      .from(summaries)
      .where(
        and(
          eq(summaries.diaryId, user.diaryId),
          eq(summaries.period, period),
          eq(summaries.periodStart, periodStart),
        ),
      )
  )[0];

async function contentOf(user: User, period: 'day' | 'week', periodStart: string) {
  const row = await summaryRow(user, period, periodStart);
  if (!row?.contentEnc || row.keyVersion === null) return null;
  return summaryContentSchema.parse(
    JSON.parse(user.cipher.decrypt(SUMMARY_FIELDS.content, row.id, row.contentEnc, row.keyVersion)),
  );
}

/** Saves a fresh daily summary the way daily_rollup leaves it. */
async function freshDay(user: User, date: string, content: Omit<DailySummaryContent, 'period'>) {
  const id = randomUUID();
  await owner.db.insert(summaries).values({
    id,
    userId: user.userId,
    diaryId: user.diaryId,
    period: 'day',
    periodStart: date,
    periodEnd: date,
    contentEnc: user.cipher.encrypt(
      SUMMARY_FIELDS.content,
      id,
      JSON.stringify({ period: 'day', ...content }),
    ),
    stale: false,
    keyVersion: 1,
    generatedAt: new Date(`${date}T21:00:00Z`),
    updatedAt: new Date(`${date}T21:00:00Z`),
  });
}

async function runRollup(user: User, period: 'day' | 'week', periodStart: string) {
  const name = period === 'day' ? 'daily_rollup' : 'weekly_rollup';
  await queues.enqueue({
    name,
    id: `${name}.${randomUUID()}`,
    data: { userId: user.userId, diaryId: user.diaryId, periodStart },
  });
}

const logsFor = async (user: User, name: string) =>
  (
    await owner.db
      .select({ status: jobsLog.status, errorCode: jobsLog.errorCode })
      .from(jobsLog)
      .where(and(eq(jobsLog.entityId, user.diaryId), eq(jobsLog.jobName, name)))
  ).map((row) => row.status);

async function settled(user: User, name: string, count = 1) {
  await expect
    .poll(async () => (await logsFor(user, name)).length, { timeout: 30_000 })
    .toBe(count);
}

describe('schedule_rollups', () => {
  it('makes a daily summary due at 02:00 local time in Kolkata and in New York', async () => {
    const kolkata = await newUser('Asia/Kolkata');
    const newYork = await newUser('America/New_York');
    await analysedEntry(kolkata, '2026-12-10');
    await analysedEntry(newYork, '2026-12-10', { changedAt: new Date('2026-12-10T22:00:00Z') });

    // Kolkata is UTC+5:30: its 02:00 on Dec 11 is 20:30 UTC on Dec 10.
    const beforeKolkata = await sweep('2026-12-10T20:29:00Z');
    expect(forUser(beforeKolkata, kolkata)).toEqual([]);
    const afterKolkata = await sweep('2026-12-10T20:31:00Z');
    expect(forUser(afterKolkata, kolkata)).toEqual(['daily_rollup 2026-12-10']);
    expect(forUser(afterKolkata, newYork)).toEqual([]);

    // New York is UTC-5 in December: its 02:00 on Dec 11 is 07:00 UTC.
    expect(forUser(await sweep('2026-12-11T06:59:00Z'), newYork)).toEqual([]);
    expect(forUser(await sweep('2026-12-11T07:01:00Z'), newYork)).toEqual([
      'daily_rollup 2026-12-10',
    ]);
  });

  it('creates no job for days without analysed entries or with a fresh summary', async () => {
    const user = await newUser();
    await analysedEntry(user, '2026-12-08');
    await freshDay(user, '2026-12-08', { summary: 'Done.', highlights: [], mood: 1 });
    // An entry still waiting for analysis has no insight yet.
    await owner.db.insert(entries).values({
      userId: user.userId,
      diaryId: user.diaryId,
      type: 'text',
      status: 'READY',
      entryDate: '2026-12-09',
      recordedAt: new Date('2026-12-09T10:00:00Z'),
      tzOffsetMinutes: 0,
      keyVersion: 1,
      updatedAt: new Date('2026-12-09T10:00:00Z'),
    });
    // A diary with AI turned off gets no summaries (DIA-4).
    const quiet = await newUser();
    await owner.db.update(diaries).set({ aiEnabled: false }).where(eq(diaries.id, quiet.diaryId));
    await analysedEntry(quiet, '2026-12-09');

    const jobs = await sweep('2026-12-12T12:00:00Z');
    expect(forUser(jobs, user)).toEqual([]);
    expect(forUser(jobs, quiet)).toEqual([]);
  });

  it('rebuilds a changed day at the next local night, not during the day', async () => {
    const user = await newUser();
    await analysedEntry(user, '2026-12-08', { changedAt: new Date('2026-12-12T09:00:00Z') });
    expect(forUser(await sweep('2026-12-12T15:00:00Z'), user)).toEqual([]);
    expect(forUser(await sweep('2026-12-13T02:05:00Z'), user)).toEqual(['daily_rollup 2026-12-08']);
  });

  it('makes a week due after local Monday 03:00 once all its days are summarised', async () => {
    const user = await newUser();
    // Week of Monday 2026-11-30.
    await analysedEntry(user, '2026-12-01');
    await analysedEntry(user, '2026-12-03');
    await freshDay(user, '2026-12-01', { summary: 'Tuesday.', highlights: [], mood: 1 });

    // Wednesday still has no daily summary: the week waits for it.
    expect(forUser(await sweep('2026-12-07T04:00:00Z'), user)).toEqual(['daily_rollup 2026-12-03']);
    await freshDay(user, '2026-12-03', { summary: 'Thursday.', highlights: [], mood: 2 });
    expect(forUser(await sweep('2026-12-07T02:59:00Z'), user)).toEqual([]);
    expect(forUser(await sweep('2026-12-07T03:01:00Z'), user)).toEqual([
      'weekly_rollup 2026-11-30',
    ]);
  });
});

describe('daily_rollup', () => {
  it('summarises the day from entry insights and saves it encrypted', async () => {
    const user = await newUser();
    const first = await analysedEntry(user, '2026-12-10', { summary: 'I ran 5 km.', mood: 2 });
    const second = await analysedEntry(user, '2026-12-10', {
      summary: 'I cooked dal.',
      mood: 0,
      changedAt: new Date('2026-12-10T11:00:00Z'),
    });
    await runRollup(user, 'day', '2026-12-10');
    await settled(user, 'daily_rollup');

    expect(calls.map((c) => c.prompt)).toEqual(['daily_summary']);
    const row = await summaryRow(user, 'day', '2026-12-10');
    expect(row).toMatchObject({
      stale: false,
      promptVersion: 'daily_summary@v1',
      periodEnd: '2026-12-10',
    });
    expect(row?.sourceEntryIds.sort()).toEqual([first, second].sort());
    expect(row?.contentEnc?.toString('utf8')).not.toContain('dal');
    expect(await contentOf(user, 'day', '2026-12-10')).toEqual({
      period: 'day',
      summary: 'I ran 5 km. I cooked dal.',
      highlights: ['Event on 2026-12-10', 'Event on 2026-12-10'],
      mood: 1,
    });
    const events = await owner.db
      .select({ type: outbox.eventType })
      .from(outbox)
      .where(eq(outbox.aggregateId, user.diaryId));
    expect(events.map((e) => e.type)).toContain('summary.ready');

    // Fresh now: running again does nothing.
    await runRollup(user, 'day', '2026-12-10');
    await settled(user, 'daily_rollup', 2);
    expect((await logsFor(user, 'daily_rollup')).sort()).toEqual(['completed', 'skipped']);
    expect(calls).toHaveLength(1);
  });

  it('needs no AI call for a day with one entry', async () => {
    const user = await newUser();
    await analysedEntry(user, '2026-12-10', { summary: 'Quiet day at home.' });
    await runRollup(user, 'day', '2026-12-10');
    await settled(user, 'daily_rollup');

    expect(calls).toEqual([]);
    expect(await contentOf(user, 'day', '2026-12-10')).toMatchObject({
      summary: 'Quiet day at home.',
      mood: 1,
    });
    expect(await summaryRow(user, 'day', '2026-12-10')).toMatchObject({ model: 'none' });
  });

  it('marks the day and its week stale when an entry changes', async () => {
    const user = await newUser();
    await freshDay(user, '2026-12-02', { summary: 'Wednesday.', highlights: [], mood: 0 });
    await owner.db.insert(summaries).values({
      userId: user.userId,
      diaryId: user.diaryId,
      period: 'week',
      periodStart: '2026-11-30',
      periodEnd: '2026-12-06',
      stale: false,
    });
    await withUser(app.db, user.userId, (tx) =>
      markDailySummariesStale(tx, [{ diaryId: user.diaryId, date: '2026-12-02' }]),
    );
    expect(await summaryRow(user, 'day', '2026-12-02')).toMatchObject({ stale: true });
    expect(await summaryRow(user, 'week', '2026-11-30')).toMatchObject({ stale: true });
  });
});

describe('weekly_rollup', () => {
  it('is built only from the daily summaries', async () => {
    const user = await newUser();
    await analysedEntry(user, '2026-12-01', { summary: 'Raw insight text that stays out.' });
    await freshDay(user, '2026-12-01', { summary: 'Tough start.', highlights: ['Bug'], mood: -1 });
    await freshDay(user, '2026-12-04', { summary: 'Shipped it.', highlights: ['Launch'], mood: 2 });
    await runRollup(user, 'week', '2026-11-30');
    await settled(user, 'weekly_rollup');

    expect(calls.map((c) => c.prompt)).toEqual(['weekly_summary']);
    const input = calls[0]?.input as WeekDay[];
    expect(input).toEqual([
      { date: '2026-12-01', summary: 'Tough start.', highlights: ['Bug'] },
      { date: '2026-12-04', summary: 'Shipped it.', highlights: ['Launch'] },
    ]);
    expect(JSON.stringify(input)).not.toContain('Raw insight');
    expect(await contentOf(user, 'week', '2026-11-30')).toMatchObject({
      period: 'week',
      summary: 'Tough start. Shipped it.',
      mood: 0.5,
      moodTrend: 'up',
    });
    expect(await summaryRow(user, 'week', '2026-11-30')).toMatchObject({
      periodEnd: '2026-12-06',
      stale: false,
    });
  });
});

// Last: the simulated outage leaves the providers' circuit breakers open.
describe('rollups without AI budget', () => {
  it('is rescheduled, not failed, when every model is out of budget', async () => {
    const user = await newUser();
    await analysedEntry(user, '2026-12-10');
    await analysedEntry(user, '2026-12-10');
    for (const id of TEXT_MODELS) gateway.control(id).failAlways('rate_limited', 60 * 60_000);
    await runRollup(user, 'day', '2026-12-10');

    await expect
      .poll(() => logsFor(user, 'daily_rollup'), { timeout: 30_000 })
      .toEqual(['deferred']);
    const delayed = await queues.queue('rollup').getJobs(['delayed']);
    expect(delayed.some((job) => (job.data as { diaryId: string }).diaryId === user.diaryId)).toBe(
      true,
    );
    expect(await summaryRow(user, 'day', '2026-12-10')).toMatchObject({
      stale: true,
      contentEnc: null,
    });
  });
});
