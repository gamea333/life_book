import { sql } from 'drizzle-orm';
import type { Database, Transaction } from './client';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** No single statement of a user's transaction may run longer than this. */
export const STATEMENT_TIMEOUT_MS = 60_000;

/**
 * Runs `fn` in a transaction scoped to one user: sets the transaction-local `app.user_id`
 * that every RLS policy checks. All access to user data must go through this.
 */
export async function withUser<T>(
  db: Database,
  userId: string,
  fn: (tx: Transaction) => Promise<T>,
): Promise<T> {
  if (!UUID_PATTERN.test(userId)) {
    throw new TypeError('withUser: userId must be a UUID');
  }
  return db.transaction(async (tx) => {
    // set_config(..., true) is SET LOCAL but accepts a bind parameter.
    await tx.execute(
      sql`SELECT set_config('app.user_id', ${userId}, true), set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true)`,
    );
    return fn(tx);
  });
}
