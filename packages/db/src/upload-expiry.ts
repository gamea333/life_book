import { sql } from 'drizzle-orm';
import type { Database } from './client';

/**
 * Users with uploads still `initiated` after their expiry time, found through a SECURITY DEFINER
 * function (migration 0004) because the job cannot see other users' rows under RLS.
 */
export async function usersWithExpiredUploads(
  db: Database,
  now: Date,
  limit: number,
): Promise<string[]> {
  const { rows } = await db.execute<{ user_id: string }>(
    sql`SELECT user_id FROM expired_upload_users(${now}, ${limit})`,
  );
  return rows.map((row) => row.user_id);
}
