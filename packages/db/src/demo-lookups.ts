import { sql } from 'drizzle-orm';
import type { Database } from './client';

/** Guests of the live demo whose time is over (DEMO-4), via migration 0012. */
export async function expiredDemoUsers(db: Database, now: Date, limit: number): Promise<string[]> {
  const { rows } = await db.execute<{ user_id: string }>(
    sql`SELECT user_id FROM expired_demo_users(${now}, ${limit})`,
  );
  return rows.map((row) => row.user_id);
}

/** How many guest accounts still take up space, expired ones not yet deleted included. */
export async function countDemoUsers(db: Database): Promise<number> {
  const { rows } = await db.execute<{ count: number }>(sql`SELECT demo_user_count() AS count`);
  return rows[0]?.count ?? 0;
}
