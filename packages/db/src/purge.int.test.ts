import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createTenant } from '../test/tenant-fixture';
import { isolatedDatabase } from '../test/isolated-database';
import { createDatabase } from './client';
import { purgeDeleted } from './purge';
import { chunks, diaries, entries, idempotencyKeys, syncChanges, transcripts } from './schema';

const urls = await isolatedDatabase();
const owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
const app = createDatabase({ url: urls.appUrl, maxConnections: 2 });

afterAll(async () => {
  await Promise.all([owner.close(), app.close()]);
});

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);

describe('purgeDeleted', () => {
  it('hard-deletes only rows past retention, with their dependants, as the app role', async () => {
    const expired = await createTenant(owner.db);
    const recent = await createTenant(owner.db);
    const untouched = await createTenant(owner.db);

    await owner.db
      .update(diaries)
      .set({ deletedAt: daysAgo(31) })
      .where(eq(diaries.userId, expired));
    await owner.db
      .update(entries)
      .set({ deletedAt: daysAgo(10) })
      .where(eq(entries.userId, recent));
    await owner.db.insert(idempotencyKeys).values({
      userId: recent,
      key: randomUUID(),
      requestHash: 'h',
      responseStatus: 200,
      createdAt: daysAgo(2),
    });

    const oldChange = {
      userId: untouched,
      entityType: 'entry',
      entityId: randomUUID(),
      op: 'delete' as const,
    };
    await owner.db.insert(syncChanges).values([
      { ...oldChange, changedAt: daysAgo(32) },
      { ...oldChange, changedAt: daysAgo(30) },
    ]);

    const result = await purgeDeleted(app.db);
    expect(result).toMatchObject({ diaries: 1, idempotencyKeys: 1, syncChanges: 1 });

    const count = async (
      table: typeof diaries | typeof entries | typeof transcripts | typeof chunks,
      userId: string,
    ) => owner.db.$count(table, eq(table.userId, userId));
    // The expired diary took its entries, transcripts and chunks with it.
    expect(await count(diaries, expired)).toBe(0);
    expect(await count(entries, expired)).toBe(0);
    expect(await count(transcripts, expired)).toBe(0);
    expect(await count(chunks, expired)).toBe(0);
    // Deleted 10 days ago: still restorable. Not deleted at all: untouched.
    expect(await count(entries, recent)).toBe(1);
    expect(await count(entries, untouched)).toBe(1);
    // One original idempotency key per tenant is fresh; only the 2-day-old one went.
    expect(await owner.db.$count(idempotencyKeys, eq(idempotencyKeys.userId, recent))).toBe(1);

    // Time travel: 21 days later the recently deleted entry is past retention too.
    const later = await purgeDeleted(app.db, { now: new Date(Date.now() + 21 * DAY) });
    expect(later.entries).toBe(1);
    expect(await count(entries, recent)).toBe(0);
    expect(await count(entries, untouched)).toBe(1);

    // Re-running finds nothing more.
    expect(await purgeDeleted(app.db)).toEqual({
      users: 0,
      diaries: 0,
      entries: 0,
      idempotencyKeys: 0,
      syncChanges: 0,
    });
  });
});
