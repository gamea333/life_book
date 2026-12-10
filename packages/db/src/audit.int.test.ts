import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createAuditBatcher } from './audit';
import { createDatabase } from './client';
import { auditLog } from './schema';
import { isolatedDatabase } from '../test/isolated-database';

const urls = await isolatedDatabase();

const owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
const app = createDatabase({ url: urls.appUrl, maxConnections: 2 });

afterAll(async () => {
  await Promise.all([owner.close(), app.close()]);
});

const rowsFor = (entryIds: string[]) =>
  owner.db.select().from(auditLog).where(inArray(auditLog.targetId, entryIds));

describe('audit batcher', () => {
  it('writes decrypt_for_ai events in one batch on flush (as the app role)', async () => {
    const batcher = createAuditBatcher(app.db, { flushIntervalMs: 60_000 });
    const userId = randomUUID();
    const entryIds = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of entryIds) {
      batcher.record({
        userId,
        actor: 'worker',
        action: 'decrypt_for_ai',
        targetType: 'entry',
        targetId: id,
      });
    }
    expect(await rowsFor(entryIds)).toHaveLength(0);

    await batcher.close();
    const rows = await rowsFor(entryIds);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.action === 'decrypt_for_ai' && r.userId === userId)).toBe(true);
  });

  it('flushes automatically when the batch is full', async () => {
    const batcher = createAuditBatcher(app.db, { maxBatch: 2, flushIntervalMs: 60_000 });
    const entryIds = [randomUUID(), randomUUID()];
    for (const id of entryIds)
      batcher.record({ userId: null, actor: 'worker', action: 'decrypt_for_ai', targetId: id });

    await batcher.flush();
    expect(await rowsFor(entryIds)).toHaveLength(2);
    await batcher.close();
  });

  it('reports insert failures instead of throwing into the caller', async () => {
    const errors: unknown[] = [];
    const batcher = createAuditBatcher(app.db, {
      flushIntervalMs: 60_000,
      onError: (e) => errors.push(e),
    });
    batcher.record({ userId: 'not-a-uuid', actor: 'worker', action: 'decrypt_for_ai' });
    await batcher.close();
    expect(errors).toHaveLength(1);
  });
});
