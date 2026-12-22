import { randomUUID } from 'node:crypto';
import { afterAll, expect, it } from 'vitest';
import { isolatedDatabase } from '../test/isolated-database';
import { createDatabase } from './client';
import { replayRecentEvents } from './outbox';
import { outbox } from './schema';

const urls = await isolatedDatabase();
const app = createDatabase({ url: urls.appUrl, maxConnections: 2 });
afterAll(() => app.close());

it('replays the events relayed just before Redis lost its data, however long ago that was', async () => {
  const stopped = Date.now() - 3 * 86_400_000;
  const relayed = (eventType: string, minutesBefore: number) => ({
    aggregateType: 'entry',
    aggregateId: randomUUID(),
    eventType,
    publishedAt: new Date(stopped - minutesBefore * 60_000),
  });
  await app.db
    .insert(outbox)
    .values([
      relayed('entry.text_changed', 60),
      relayed('entry.text_changed', 5),
      relayed('entry.analyzed', 1),
      relayed('entry.reanalyze_requested', 1),
      relayed('entry.status_changed', 0),
    ]);

  expect(await replayRecentEvents(app.db, 15 * 60_000)).toBe(2);
  const rows = await app.db.select().from(outbox).orderBy(outbox.id);
  expect(rows.map((row) => row.publishedAt === null)).toEqual([false, true, true, false, false]);
});
