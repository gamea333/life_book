import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTenant } from '../test/tenant-fixture';
import { createDatabase, type Transaction } from './client';
import { diaries } from './schema';
import { withUser } from './with-user';
import { isolatedDatabase } from '../test/isolated-database';

const urls = await isolatedDatabase();

/** Tables isolated per user. `users` is keyed by `id`, all others by `user_id`. */
const USER_TABLES = [
  'users',
  'oauth_accounts',
  'devices',
  'refresh_tokens',
  'email_tokens',
  'user_keys',
  'diaries',
  'entries',
  'media_assets',
  'uploads',
  'transcripts',
  'transcript_parts',
  'entry_insights',
  'chunks',
  'summaries',
  'conversations',
  'messages',
  'sync_changes',
  'idempotency_keys',
  'exports',
];
const SYSTEM_TABLES = ['ai_usage', 'audit_log', 'jobs_log', 'outbox'];

const owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
const app = createDatabase({ url: urls.appUrl, maxConnections: 2 });

let userA: string;
let userB: string;

beforeAll(async () => {
  userA = await createTenant(owner.db);
  userB = await createTenant(owner.db);
});

afterAll(async () => {
  await Promise.all([owner.close(), app.close()]);
});

async function countRows(tx: Transaction, table: string, ownedBy?: string): Promise<number> {
  const column = sql.identifier(table === 'users' ? 'id' : 'user_id');
  const filter = ownedBy ? sql` WHERE ${column} = ${ownedBy}` : sql``;
  const result = await tx.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)}${filter}`,
  );
  return result.rows[0]?.n ?? -1;
}

describe('row-level security', () => {
  it('covers every table in the schema: user tables forced RLS, system tables explicit', async () => {
    const { rows } = await owner.pool.query<{
      relname: string;
      rls: boolean;
      forced: boolean;
      policies: number;
    }>(`
      SELECT c.relname, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'`);

    expect(rows.map((r) => r.relname).sort()).toEqual([...USER_TABLES, ...SYSTEM_TABLES].sort());
    for (const row of rows) {
      const isUserTable = USER_TABLES.includes(row.relname);
      expect({
        table: row.relname,
        rls: row.rls,
        forced: row.forced,
        hasPolicy: row.policies > 0,
      }).toEqual({
        table: row.relname,
        rls: isUserTable,
        forced: isUserTable,
        hasPolicy: isUserTable,
      });
    }
  });

  it('the app role cannot bypass RLS', async () => {
    const { rows } = await app.pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user',
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it.each(USER_TABLES)("%s: user A sees only their own row, never B's", async (table) => {
    await withUser(app.db, userA, async (tx) => {
      expect(await countRows(tx, table)).toBe(1);
      expect(await countRows(tx, table, userA)).toBe(1);
      expect(await countRows(tx, table, userB)).toBe(0);
    });
  });

  it.each(USER_TABLES)('%s: no rows without app.user_id (fail-closed)', async (table) => {
    await app.db.transaction(async (tx) => {
      expect(await countRows(tx, table)).toBe(0);
    });
  });

  it('cannot insert a row owned by another user', async () => {
    await expect(
      withUser(app.db, userA, (tx) =>
        tx.insert(diaries).values({ userId: userB, nameEnc: Buffer.from('x'), keyVersion: 1 }),
      ),
    ).rejects.toThrow();
  });

  it("cannot update or delete another user's rows", async () => {
    await withUser(app.db, userA, async (tx) => {
      const updated = await tx.execute(
        sql`UPDATE diaries SET sort_order = 99 WHERE user_id = ${userB}`,
      );
      const deleted = await tx.execute(sql`DELETE FROM entries WHERE user_id = ${userB}`);
      expect(updated.rowCount).toBe(0);
      expect(deleted.rowCount).toBe(0);
    });
  });

  it('app.user_id does not leak to the next transaction on a pooled connection', async () => {
    await withUser(app.db, userA, async () => {});
    await app.db.transaction(async (tx) => {
      expect(await countRows(tx, 'diaries')).toBe(0);
    });
  });

  it('withUser rejects non-UUID input', async () => {
    await expect(withUser(app.db, "x' OR 1=1 --", async () => {})).rejects.toThrow(TypeError);
  });

  it('the app role can append to the audit log but not read it', async () => {
    await app.pool.query(
      `INSERT INTO audit_log (user_id, actor, action) VALUES ($1, 'user', 'login')`,
      [randomUUID()],
    );
    await expect(app.pool.query('SELECT * FROM audit_log')).rejects.toThrow(/permission denied/);
  });
});
