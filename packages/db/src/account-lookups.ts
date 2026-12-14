import { sql } from 'drizzle-orm';
import type { Database } from './client';

/**
 * Users whose account deletion is waiting to be purged (PRIV-3), oldest first. Found through a
 * SECURITY DEFINER function (migration 0010) because the job cannot see other users under RLS.
 */
export async function usersBeingDeleted(db: Database, limit: number): Promise<string[]> {
  const { rows } = await db.execute<{ user_id: string }>(
    sql`SELECT user_id FROM deleting_account_users(${limit})`,
  );
  return rows.map((row) => row.user_id);
}

/** Users with a ready export past its download window (PRIV-2), via migration 0010. */
export async function usersWithExpiredExports(
  db: Database,
  now: Date,
  limit: number,
): Promise<string[]> {
  const { rows } = await db.execute<{ user_id: string }>(
    sql`SELECT user_id FROM expired_export_users(${now}, ${limit})`,
  );
  return rows.map((row) => row.user_id);
}
