import { sql } from 'drizzle-orm';
import type { Database } from './client';

/**
 * Users with entries stuck in a background step since `before`, found through a SECURITY DEFINER
 * function (migration 0005) because the reaper cannot see other users' rows under RLS.
 */
export async function usersWithStuckEntries(
  db: Database,
  before: Date,
  now: Date,
  limit: number,
): Promise<string[]> {
  const { rows } = await db.execute<{ user_id: string }>(
    sql`SELECT user_id FROM stuck_entry_users(${before}, ${now}, ${limit})`,
  );
  return rows.map((row) => row.user_id);
}
