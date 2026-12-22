import { and, eq, isNull } from 'drizzle-orm';
import type { Transaction } from './client';
import { appendOutboxEvent } from './outbox';
import { devices, refreshTokens, userKeys, users } from './schema';

/**
 * Starts deleting an account (PRIV-3): signs out every device, destroys the data key
 * (crypto-shredding: every encrypted row and file becomes unreadable at once), marks the user
 * `deleting` and queues `delete_account` to remove rows and files. Returns false when the account
 * is gone or already being deleted. Must run inside withUser(userId).
 */
export async function beginAccountDeletion(
  tx: Transaction,
  userId: string,
  now: Date,
): Promise<boolean> {
  const [locked] = await tx
    .select({ status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .for('update');
  if (!locked || locked.status === 'deleting') return false;

  await tx.update(users).set({ status: 'deleting', deletedAt: now }).where(eq(users.id, userId));
  await tx.update(devices).set({ revokedAt: now }).where(isNull(devices.revokedAt));
  await tx
    .update(refreshTokens)
    .set({ revokedAt: now })
    .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
  await tx.delete(userKeys).where(eq(userKeys.userId, userId));
  await appendOutboxEvent(tx, { type: 'account.deletion_requested', userId });
  return true;
}
