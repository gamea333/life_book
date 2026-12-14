import { randomUUID } from 'node:crypto';
import { schema, transitionEntry, withUser } from '@lifebook/db';
import { JobQueues, RedisLiveEventPublisher, relayOutbox } from '@lifebook/jobs';
import type { EntryStatus, ServerEvent } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createDiary } from '../../../test/content-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { devices } = schema;

const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
  storageBucket: 'events-int-test',
  config: { EVENTS_HEARTBEAT_SECONDS: '0.2' },
});
await app.listen({ host: '127.0.0.1', port: 0 });
const address = app.server.address();
const baseUrl = `http://127.0.0.1:${String(typeof address === 'object' && address ? address.port : 0)}`;

const producer = new Redis(inject('redisUrl'), { maxRetriesPerRequest: 1 });
const queues = new JobQueues(producer);
const publisher = new RedisLiveEventPublisher(producer);

afterAll(async () => {
  await queues.close();
  producer.disconnect();
  await close();
});

interface Frame {
  id?: string;
  event?: string;
  data?: string;
  comment?: string;
  retry?: string;
}

/** A minimal SSE reader over fetch, as the web client will use (it sends the bearer header). */
async function openStream(token: string) {
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/v1/events`, {
    headers: bearer(token),
    signal: controller.signal,
  });
  const frames: Frame[] = [];
  let ended = false;
  const done = (async () => {
    if (!response.body) return;
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk as Uint8Array, { stream: true });
        let end: number;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const frame: Frame = {};
          for (const line of buffer.slice(0, end).split('\n')) {
            if (line.startsWith(':')) frame.comment = line.slice(1).trim();
            else {
              const colon = line.indexOf(':');
              const field = line.slice(0, colon) as keyof Frame;
              frame[field] = line.slice(colon + 1).trim();
            }
          }
          frames.push(frame);
          buffer = buffer.slice(end + 2);
        }
      }
    } catch {
      // Aborted by the test.
    }
    ended = true;
  })();
  const events = () =>
    frames.filter((f) => f.event).map((f) => JSON.parse(f.data ?? '{}') as ServerEvent);
  return {
    response,
    frames,
    events,
    ended: () => ended,
    close: async () => {
      controller.abort();
      await done;
    },
  };
}

async function userWithEntry() {
  const { session } = await signedInUser(app, mailer);
  const token = session.accessToken;
  const diary = await createDiary(app, token);
  return { token, diary, userId: session.user.id };
}

async function relayAll() {
  for (;;) {
    const result = await relayOutbox(services.database.db, queues, publisher);
    if (result.error) throw result.error;
    if (!result.remaining) return;
  }
}

describe('GET /v1/events', () => {
  it('streams entry.status_changed events in order', async () => {
    const { token, diary, userId } = await userWithEntry();
    const stream = await openStream(token);
    expect(stream.response.status).toBe(200);
    expect(stream.response.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(stream.response.headers.get('cache-control')).toBe('no-cache, no-transform');
    await expect.poll(() => stream.frames[0]).toEqual({ retry: '3000' });

    // A voice note's upload starts and is cancelled through the API, then the pipeline moves it.
    const entryId = randomUUID();
    const init = await app.inject({
      method: 'POST',
      url: '/v1/uploads',
      headers: bearer(token),
      payload: {
        entryId,
        diaryId: diary.id,
        type: 'audio',
        entryDate: '2026-12-01',
        recordedAt: '2026-12-01T08:30:00Z',
        tzOffsetMinutes: 0,
        mime: 'audio/webm',
        sizeBytes: 1024,
      },
    });
    expect(init.statusCode).toBe(201);
    const uploadId = init.json<{ id: string }>().id;
    await app.inject({ method: 'DELETE', url: `/v1/uploads/${uploadId}`, headers: bearer(token) });
    for (const status of [
      'UPLOADING',
      'UPLOADED',
      'PROCESSING_MEDIA',
      'TRANSCRIBING',
      'FAILED',
    ] as EntryStatus[]) {
      await withUser(services.database.db, userId, (tx) => transitionEntry(tx, entryId, status));
    }
    await relayAll();

    const expected = [
      'DRAFT',
      'UPLOADING',
      'UPLOADED',
      'PROCESSING_MEDIA',
      'TRANSCRIBING',
      'FAILED',
    ];
    await expect
      .poll(() =>
        stream.events().map((e) => (e.type === 'entry.status_changed' ? e.status : e.type)),
      )
      .toEqual(expected);
    expect(stream.events()[5]).toEqual({
      type: 'entry.status_changed',
      entryId,
      diaryId: diary.id,
      status: 'FAILED',
      failureCode: 'PROCESSING_FAILED',
    });
    const ids = stream.frames.filter((f) => f.event).map((f) => Number(f.id));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    expect(
      stream.frames.filter((f) => f.event).every((f) => f.event === 'entry.status_changed'),
    ).toBe(true);
    await stream.close();
  });

  it("delivers only the user's own events", async () => {
    const alice = await userWithEntry();
    const bob = await userWithEntry();
    const bobStream = await openStream(bob.token);
    const aliceStream = await openStream(alice.token);
    await expect.poll(() => bobStream.frames.length).toBeGreaterThan(0);

    const aliceUpload = await app.inject({
      method: 'POST',
      url: '/v1/uploads',
      headers: bearer(alice.token),
      payload: {
        entryId: randomUUID(),
        diaryId: alice.diary.id,
        type: 'audio',
        entryDate: '2026-12-01',
        recordedAt: '2026-12-01T08:30:00Z',
        tzOffsetMinutes: 0,
        mime: 'audio/webm',
        sizeBytes: 1024,
      },
    });
    await app.inject({
      method: 'DELETE',
      url: `/v1/uploads/${aliceUpload.json<{ id: string }>().id}`,
      headers: bearer(alice.token),
    });
    await relayAll();

    await expect.poll(() => aliceStream.events()).toHaveLength(1);
    expect(bobStream.events()).toHaveLength(0);
    await Promise.all([aliceStream.close(), bobStream.close()]);
  });

  it('sends heartbeats and ends the stream once the device is signed out', async () => {
    const { token, userId } = await userWithEntry();
    const stream = await openStream(token);
    await expect.poll(() => stream.frames.some((f) => f.comment === 'ping')).toBe(true);

    await owner.db.update(devices).set({ revokedAt: new Date() }).where(eq(devices.userId, userId));
    await expect.poll(() => stream.ended(), { timeout: 5_000 }).toBe(true);
    await stream.close();
  });

  it('requires an access token', async () => {
    const response = await fetch(`${baseUrl}/v1/events`);
    expect(response.status).toBe(401);
    expect(((await response.json()) as { code: string }).code).toBe('AUTH_REQUIRED');
  });
});
