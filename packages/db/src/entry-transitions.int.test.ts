import { IllegalTransitionError } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { isolatedDatabase } from '../test/isolated-database';
import { createDatabase } from './client';
import { transitionEntry } from './entry-transitions';
import { entries, outbox, syncChanges } from './schema';
import { insertTestEntry } from './testing';
import { withUser } from './with-user';

const urls = await isolatedDatabase();
const owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
const app = createDatabase({ url: urls.appUrl, maxConnections: 2 });

afterAll(async () => {
  await Promise.all([owner.close(), app.close()]);
});

describe('transitionEntry', () => {
  it('moves the entry and records a sync change and a status event, as the app role', async () => {
    const { userId, diaryId, entryId } = await insertTestEntry(owner.db, { status: 'UPLOADED' });

    const row = await withUser(app.db, userId, (tx) =>
      transitionEntry(tx, entryId, 'FAILED', { failureCode: 'MEDIA_INVALID' }),
    );
    expect(row).toMatchObject({ status: 'FAILED', failureCode: 'MEDIA_INVALID' });

    const [event] = await owner.db.select().from(outbox).where(eq(outbox.aggregateId, entryId));
    expect(event).toMatchObject({
      aggregateType: 'entry',
      eventType: 'entry.status_changed',
      payload: { entryId, userId, diaryId, status: 'FAILED', failureCode: 'MEDIA_INVALID' },
    });
    expect(await owner.db.$count(syncChanges, eq(syncChanges.entityId, entryId))).toBe(1);

    // Retrying clears the failure code.
    await withUser(app.db, userId, (tx) => transitionEntry(tx, entryId, 'PROCESSING_MEDIA'));
    const [entry] = await owner.db.select().from(entries).where(eq(entries.id, entryId));
    expect(entry).toMatchObject({ status: 'PROCESSING_MEDIA', failureCode: null });
  });

  it('rejects an illegal transition and writes nothing', async () => {
    const { userId, entryId } = await insertTestEntry(owner.db, { status: 'READY' });

    await expect(
      withUser(app.db, userId, (tx) => transitionEntry(tx, entryId, 'UPLOADING')),
    ).rejects.toThrow(IllegalTransitionError);

    const [entry] = await owner.db.select().from(entries).where(eq(entries.id, entryId));
    expect(entry?.status).toBe('READY');
    expect(await owner.db.$count(outbox, eq(outbox.aggregateId, entryId))).toBe(0);
  });

  it("returns null for an entry the user cannot see (another user's)", async () => {
    const a = await insertTestEntry(owner.db);
    const b = await insertTestEntry(owner.db);
    expect(
      await withUser(app.db, b.userId, (tx) => transitionEntry(tx, a.entryId, 'PROCESSING_MEDIA')),
    ).toBeNull();
  });
});
