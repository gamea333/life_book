import { sql } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { isolatedDatabase } from '../test/isolated-database';
import { createDatabase } from './client';

const urls = await isolatedDatabase();
const app = createDatabase({ url: urls.appUrl, maxConnections: 1 });
const owner = createDatabase({ url: urls.ownerUrl, maxConnections: 1 });
afterAll(() => Promise.all([app.close(), owner.close()]));

it('survives a connection lost in the middle of a transaction', async () => {
  // An unhandled client error would fail this run, as it would crash the API or worker.
  const transaction = app.db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    await owner.db.execute(sql`SELECT pg_terminate_backend(${rows[0]?.pid})`);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await tx.execute(sql`SELECT 1`);
  });
  await expect(transaction).rejects.toThrow();
  expect((await app.db.execute(sql`SELECT 1 AS ok`)).rows).toEqual([{ ok: 1 }]);
});
