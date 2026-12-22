import { schema, type Transaction } from '@lifebook/db';
import { AppError, GUEST_LIMITS } from '@lifebook/shared';
import { count, eq, sql } from 'drizzle-orm';

const { entries, users } = schema;

/** Whether the user is a guest of the live demo. Must run inside withUser(userId). */
export async function isGuest(tx: Transaction, userId: string): Promise<boolean> {
  const [user] = await tx.select({ isDemo: users.isDemo }).from(users).where(eq(users.id, userId));
  return user?.isDemo ?? false;
}

/**
 * DEMO-2: caps what a guest adds. Call right after inserting an entry; throwing rolls it back.
 * Deleted entries count too, so deleting does not buy more recordings (each costs AI budget).
 */
export async function assertGuestMayAddEntry(tx: Transaction, userId: string): Promise<void> {
  if (!(await isGuest(tx, userId))) return;
  const [used] = await tx
    .select({
      entries: count(),
      recordings: count(sql`CASE WHEN ${entries.type} IN ('audio', 'video') THEN 1 END`),
    })
    .from(entries);
  if ((used?.recordings ?? 0) > GUEST_LIMITS.recordings) {
    throw new AppError(
      'DEMO_LIMIT_REACHED',
      `The demo includes ${String(GUEST_LIMITS.recordings)} recordings, and you have used them all`,
    );
  }
  if ((used?.entries ?? 0) > GUEST_LIMITS.entries) {
    throw new AppError(
      'DEMO_LIMIT_REACHED',
      `The demo includes ${String(GUEST_LIMITS.entries)} entries, and you have used them all`,
    );
  }
}
