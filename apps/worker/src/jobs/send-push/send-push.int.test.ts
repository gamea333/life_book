import { randomUUID } from 'node:crypto';
import { DEVICE_FIELDS, generateKey, Keyring, KeyService, userCipher } from '@lifebook/crypto';
import {
  createDatabase,
  createUserKeyLoader,
  schema,
  transitionEntry,
  withUser,
  type DatabaseConnection,
} from '@lifebook/db';
import {
  cloneTestDatabase,
  insertTestEntry,
  startTestDatabase,
  type TestDatabase,
} from '@lifebook/db/testing';
import { relayOutbox, type JobRequest, type LiveEventMessage } from '@lifebook/jobs';
import { createLogger } from '@lifebook/observability';
import type { Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { SendPushProcessor, type PushSender } from './send-push';

const { devices, userKeys } = schema;
let database: TestDatabase;
let owner: DatabaseConnection;
let app: DatabaseConnection;

beforeAll(async () => {
  database = await startTestDatabase();
  const urls = await cloneTestDatabase(database);
  owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
  app = createDatabase({ url: urls.appUrl, maxConnections: 2 });
});
afterAll(async () => {
  await Promise.all([owner.close(), app.close()]);
  await database.stop();
});

it('reaches the browser by live event and phones by push, and forgets dead tokens', async () => {
  const keyring = new Keyring(new Map([[1, generateKey()]]), 1);
  const keys = new KeyService({ keyring, loadUserKey: createUserKeyLoader(app.db) });
  const { userId, entryId } = await insertTestEntry(owner.db, { status: 'EMBEDDING' });
  await owner.db.insert(userKeys).values({ userId, ...keys.createUserKey(userId).stored });
  const cipher = await userCipher(keys, userId);
  const phone = (token: string, more: Partial<typeof devices.$inferInsert> = {}) => {
    const id = randomUUID();
    const pushTokenEnc = cipher.encrypt(DEVICE_FIELDS.pushToken, id, token);
    return {
      id,
      userId,
      name: token,
      platform: 'android' as const,
      pushTokenEnc,
      keyVersion: 1,
      ...more,
    };
  };
  await owner.db
    .insert(devices)
    .values([
      phone('pixel'),
      phone('app-removed'),
      phone('signed-out', { revokedAt: new Date() }),
      { userId, name: 'browser', platform: 'web' },
    ]);

  await withUser(app.db, userId, (tx) => transitionEntry(tx, entryId, 'READY'));
  const live: LiveEventMessage[] = [];
  const jobs: JobRequest[] = [];
  const relay = await relayOutbox(
    app.db,
    { enqueue: (job) => Promise.resolve(void jobs.push(job)) },
    { publish: (_user, message) => Promise.resolve(void live.push(message)) },
    { push: true },
  );
  expect(relay.error).toBeUndefined();
  expect(live).toMatchObject([{ type: 'entry.status_changed', entryId, status: 'READY' }]);
  expect(jobs.map((job) => job.name)).toEqual(['send_push']);

  const send = vi.fn<PushSender['send']>(({ token }) =>
    Promise.resolve(token === 'app-removed' ? 'unregistered' : 'sent'),
  );
  const logger = createLogger({ service: 'test', level: 'silent' });
  const processor = new SendPushProcessor({ db: app.db, logger }, { keys, sender: { send } });
  const [job] = jobs;
  const run = () =>
    processor.run({ id: job?.id, data: job?.data, attemptsMade: 0, opts: {} } as unknown as Job);
  expect(await run()).toBe('completed');
  expect(send.mock.calls.map(([message]) => message.token).sort()).toEqual([
    'app-removed',
    'pixel',
  ]);
  expect(send.mock.calls[0]?.[0]).toMatchObject({
    platform: 'android',
    collapseKey: job?.id,
    event: { type: 'entry.status_changed', entryId, status: 'READY' },
  });

  // The removed app is not tried again.
  send.mockClear();
  await run();
  expect(send.mock.calls.map(([message]) => message.token)).toEqual(['pixel']);
  const [browser] = await owner.db.select().from(devices).where(eq(devices.name, 'browser'));
  expect(browser?.pushTokenEnc).toBeNull();
});
