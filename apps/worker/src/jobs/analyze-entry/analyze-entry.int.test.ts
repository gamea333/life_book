import { randomUUID } from 'node:crypto';
import { createGateway, type AiGateway } from '@lifebook/ai-gateway';
import {
  ENTRY_FIELDS,
  generateKey,
  INSIGHT_FIELDS,
  KeyService,
  Keyring,
  TRANSCRIPT_FIELDS,
  UserCipher,
} from '@lifebook/crypto';
import { createDatabase, createUserKeyLoader, schema, type DatabaseConnection } from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { jobId, JobQueues, jobsForEvent } from '@lifebook/jobs';
import { startTestRedis, type TestRedis } from '@lifebook/jobs/testing';
import { createLogger } from '@lifebook/observability';
import { and, arrayContains, eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startQueueWorkers, type QueueWorkers } from '../../runtime/queue-workers';
import { AnalyzeEntryProcessor } from './analyze-entry';

const { aiUsage, diaries, entries, entryInsights, jobsLog, outbox, transcripts, userKeys, users } =
  schema;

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
/** Prompt ids sent to the gateway, in order. */
let calls: string[] = [];

beforeAll(async () => {
  [database, redis] = await Promise.all([startTestDatabase(), startTestRedis()]);
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 4 });
  producer = new Redis(redis.url, { maxRetriesPerRequest: 1 });
  queues = new JobQueues(producer, { ai: { attempts: 1 } });
  keyService = new KeyService({
    keyring: new Keyring(new Map([[1, generateKey()]]), 1),
    loadUserKey: createUserKeyLoader(app.db),
  });
  gateway = createGateway({ redis: producer, db: app.db, env: {} });

  const logger = createLogger({ service: 'worker-test', level: 'silent' });
  workerRedis = new Redis(redis.url, { maxRetriesPerRequest: null });
  workers = startQueueWorkers(
    workerRedis,
    [
      new AnalyzeEntryProcessor(
        { db: app.db, logger },
        {
          keys: keyService,
          gateway: {
            runDetailed: (prompt, input, ctx) => {
              calls.push(prompt.id);
              return gateway.runDetailed(prompt, input, ctx);
            },
          },
        },
      ),
    ],
    logger,
  );
}, 240_000);

afterEach(async () => {
  calls = [];
  for (const id of ['gemini_lite', 'groq_llm', 'local_llm']) {
    gateway.control(id).answer = undefined;
  }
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

const words = (
  n: number,
  sentence = 'I walked to the market with Priya and bought fresh mangoes.',
) => {
  const out: string[] = [];
  while (out.length < n) out.push(...sentence.split(' '));
  return `${out.slice(0, n).join(' ')}.`;
};

/** A user with a key; `consent` and the diary template are set as given. */
type Template = 'custom' | 'gym';
async function newUser({
  consent = true,
  template = 'custom',
}: { consent?: boolean; template?: Template } = {}) {
  const fixture = await insertTestEntry(owner.db, { status: 'READY' });
  const { userId, diaryId } = fixture;
  const { stored } = keyService.createUserKey(userId);
  await owner.db.insert(userKeys).values({ userId, ...stored });
  await owner.db.update(users).set({ aiConsent: consent }).where(eq(users.id, userId));
  await owner.db.update(diaries).set({ template }).where(eq(diaries.id, diaryId));
  const cipher = new UserCipher(userId, await keyService.getUserKeys(userId));
  return { userId, diaryId, cipher };
}
type User = Awaited<ReturnType<typeof newUser>>;

/** A saved text entry, as the API writes it. */
async function textEntry(user: User, text: string, entryDate = '2026-12-10') {
  const id = randomUUID();
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
  const json = JSON.stringify(doc);
  await owner.db.insert(entries).values({
    id,
    userId: user.userId,
    diaryId: user.diaryId,
    type: 'text',
    status: 'READY',
    entryDate,
    recordedAt: new Date(),
    tzOffsetMinutes: 0,
    contentEnc: user.cipher.encrypt(ENTRY_FIELDS.content, id, json),
    contentHash: user.cipher.fingerprint(json),
    wordCount: text.split(/\s+/).length,
    keyVersion: 1,
  });
  return id;
}

/** A voice entry whose transcript was just saved, as the transcribe job leaves it. */
async function transcribedEntry(user: User, text: string) {
  const { entryId } = await insertTestEntry(owner.db, { userId: user.userId, status: 'ANALYZING' });
  await owner.db.update(entries).set({ diaryId: user.diaryId }).where(eq(entries.id, entryId));
  await owner.db.insert(transcripts).values({
    entryId,
    userId: user.userId,
    language: 'en',
    textEnc: user.cipher.encrypt(TRANSCRIPT_FIELDS.text, entryId, text),
    segmentsEnc: user.cipher.encrypt(TRANSCRIPT_FIELDS.segments, entryId, '[]'),
    provider: 'fake',
    model: 'fake',
    keyVersion: 1,
  });
  return entryId;
}

const analyse = (userId: string, entryId: string) =>
  queues.enqueue({
    name: 'analyze_entry',
    id: jobId('analyze_entry', entryId, randomUUID()),
    data: { entryId, userId },
  });

const doneJobs = async (entryId: string) =>
  (
    await owner.db
      .select({ status: jobsLog.status })
      .from(jobsLog)
      .where(and(eq(jobsLog.entityId, entryId), eq(jobsLog.jobName, 'analyze_entry')))
  ).map((r) => r.status);

async function settled(entryId: string, count = 1) {
  await expect.poll(async () => (await doneJobs(entryId)).length, { timeout: 30_000 }).toBe(count);
}

const insightOf = async (entryId: string) =>
  (await owner.db.select().from(entryInsights).where(eq(entryInsights.entryId, entryId)))[0];

const statusOf = async (entryId: string) =>
  (await owner.db.select().from(entries).where(eq(entries.id, entryId)))[0];

describe('analyze_entry', () => {
  it('stores the insight encrypted, with tags and mood queryable, and moves media on', async () => {
    const user = await newUser();
    const entryId = await transcribedEntry(user, words(80));
    await analyse(user.userId, entryId);
    await settled(entryId);

    expect(calls).toEqual(['analyze_entry']);
    expect(await statusOf(entryId)).toMatchObject({ status: 'EMBEDDING' });
    const insight = await insightOf(entryId);
    expect(insight).toMatchObject({
      tags: ['daily-life'],
      moodScore: 1,
      moodLabel: 'content',
      promptVersion: 'analyze_entry@v1',
      model: 'gemini-3.5-flash-lite',
      stale: false,
    });
    const summary = user.cipher.decrypt(
      INSIGHT_FIELDS.summary,
      entryId,
      insight?.summaryEnc ?? Buffer.alloc(0),
      1,
    );
    expect(summary).toContain('I walked to the market');
    expect(insight?.summaryEnc?.toString('utf8')).not.toContain('market');

    // Tags and mood are plain columns, so they can be filtered on.
    const tagged = await owner.db
      .select({ entryId: entryInsights.entryId })
      .from(entryInsights)
      .where(
        and(arrayContains(entryInsights.tags, ['daily-life']), eq(entryInsights.moodScore, 1)),
      );
    expect(tagged.map((r) => r.entryId)).toContain(entryId);
    const events = await owner.db.select().from(outbox).where(eq(outbox.aggregateId, entryId));
    expect(events.map((e) => e.eventType)).toContain('entry.analyzed');
  });

  it('runs one analysis for ten saves while typing', async () => {
    const user = await newUser();
    const entryId = await textEntry(user, words(120));
    for (let save = 0; save < 10; save += 1) {
      const [job] = jobsForEvent(
        { type: 'entry.text_changed', entryId, userId: user.userId },
        1_000 + save,
      );
      if (!job?.debounce) throw new Error('text edits must be debounced');
      // Two minutes in production; shortened for the test.
      await queues.enqueue({ ...job, debounce: { ...job.debounce, delayMs: 300 } });
    }
    await settled(entryId);
    await new Promise((resolve) => setTimeout(resolve, 800));

    expect(await doneJobs(entryId)).toEqual(['completed']);
    expect(calls).toEqual(['analyze_entry']);
    expect(await insightOf(entryId)).toBeDefined();
  });

  it("analyses a photo's caption like written text", async () => {
    const user = await newUser();
    const entryId = await textEntry(user, words(60));
    await owner.db.update(entries).set({ type: 'image' }).where(eq(entries.id, entryId));
    await analyse(user.userId, entryId);
    await settled(entryId);
    expect(calls).toHaveLength(1);
    expect(await insightOf(entryId)).toMatchObject({ stale: false });
    expect((await statusOf(entryId))?.status).toBe('READY');
  });

  it('summarises an entry under 40 words locally, with no AI call', async () => {
    const user = await newUser();
    const entryId = await textEntry(user, 'Lazy Sunday. Watched a film and slept early.');
    await analyse(user.userId, entryId);
    await settled(entryId);

    expect(calls).toEqual([]);
    expect(await insightOf(entryId)).toMatchObject({
      promptVersion: 'heuristic@v1',
      model: 'heuristic',
      tags: [],
      moodScore: null,
    });
    expect(await owner.db.select().from(aiUsage).where(eq(aiUsage.userId, user.userId))).toEqual(
      [],
    );
  });

  it('condenses a ~20k-token transcript within the call cap', async () => {
    const user = await newUser();
    const entryId = await transcribedEntry(user, words(15_000));
    await analyse(user.userId, entryId);
    await settled(entryId);

    const condensed = calls.filter((c) => c === 'condense_part').length;
    expect(condensed).toBeGreaterThan(1);
    expect(calls.length).toBeLessThanOrEqual(8);
    expect(calls.at(-1)).toBe('analyze_entry');
    expect(await statusOf(entryId)).toMatchObject({ status: 'EMBEDDING' });
    const [usage] = await owner.db.select().from(aiUsage).where(eq(aiUsage.userId, user.userId));
    // Parts with identical text are answered from the gateway cache, not the provider.
    expect(usage?.requests).toBeGreaterThan(0);
    expect(usage?.requests).toBeLessThanOrEqual(calls.length);
  });

  it('analyses short entries of the same day in one call, then skips them', async () => {
    const user = await newUser();
    const ids = [
      await textEntry(user, words(60)),
      await textEntry(
        user,
        words(70, 'Long meeting about the launch plan with the whole team today.'),
      ),
      await textEntry(
        user,
        words(50, 'Cooked dinner for my parents and we watched old photos together.'),
      ),
    ];
    await analyse(user.userId, ids[0] ?? '');
    await settled(ids[0] ?? '');
    expect(calls).toEqual(['analyze_entry']);
    for (const id of ids) expect(await insightOf(id)).toBeDefined();

    // Their own jobs find them up to date: no further calls.
    for (const id of ids.slice(1)) await analyse(user.userId, id);
    for (const id of ids.slice(1)) await settled(id);
    expect(calls).toEqual(['analyze_entry']);
  });

  it('does not analyse unchanged text twice', async () => {
    const user = await newUser();
    const entryId = await textEntry(user, words(90));
    await analyse(user.userId, entryId);
    await settled(entryId);
    await analyse(user.userId, entryId);
    await settled(entryId, 2);
    expect(calls).toEqual(['analyze_entry']);
  });

  it('makes no AI call for a diary with AI off, but still queues search indexing', async () => {
    const user = await newUser();
    await owner.db.update(diaries).set({ aiEnabled: false }).where(eq(diaries.id, user.diaryId));
    const entryId = await textEntry(user, words(90), '2026-12-12');
    await analyse(user.userId, entryId);
    await settled(entryId);
    expect(calls).toEqual([]);
    expect(await insightOf(entryId)).toBeUndefined();
    const events = await owner.db.select().from(outbox).where(eq(outbox.aggregateId, entryId));
    expect(events.map((e) => e.eventType)).toEqual(['entry.analyzed']);
  });

  it('extracts workout metrics for a gym diary', async () => {
    const user = await newUser({ template: 'gym' });
    const entryId = await textEntry(
      user,
      words(60, 'Did five sets of squats at sixty kilos and ten minutes of rowing.'),
    );
    await analyse(user.userId, entryId);
    await settled(entryId);
    const insight = await insightOf(entryId);
    const metrics = user.cipher.decrypt(
      INSIGHT_FIELDS.metrics,
      entryId,
      insight?.metricsEnc ?? Buffer.alloc(0),
      1,
    );
    expect(JSON.parse(metrics)).toEqual({ exercises: [], durationMinutes: null });
  });

  it('uses the local model without AI consent', async () => {
    const user = await newUser({ consent: false });
    const entryId = await transcribedEntry(user, words(80));
    await analyse(user.userId, entryId);
    await settled(entryId);
    expect(await insightOf(entryId)).toMatchObject({ model: 'llama3.1:8b' });
  });

  it('fails a voice entry with AI_OUTPUT_INVALID after one repair', async () => {
    const user = await newUser();
    gateway.control('gemini_lite').answer = () => 'not json at all';
    const entryId = await transcribedEntry(user, words(80));
    await analyse(user.userId, entryId);
    await settled(entryId);
    expect(gateway.control('gemini_lite').calls).toBeGreaterThanOrEqual(2);
    // The attempt is logged just before the entry is marked failed.
    await expect
      .poll(async () => (await statusOf(entryId))?.status, { timeout: 10_000 })
      .toBe('FAILED');
    expect(await statusOf(entryId)).toMatchObject({ failureCode: 'AI_OUTPUT_INVALID' });
    expect(await insightOf(entryId)).toBeUndefined();
  });

  it('leaves a text entry READY when its analysis fails', async () => {
    const user = await newUser();
    gateway.control('gemini_lite').answer = () => 'not json at all';
    const entryId = await textEntry(user, words(80), '2026-12-11');
    await analyse(user.userId, entryId);
    await settled(entryId);
    expect(await statusOf(entryId)).toMatchObject({ status: 'READY' });
  });
});
