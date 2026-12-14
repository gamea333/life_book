import { appendOutboxEvent, schema, withUser, type Database } from '@lifebook/db';
import { AppError } from '@lifebook/shared';
import { and, eq, isNull } from 'drizzle-orm';
import type { RequestMeta } from '../auth/auth.service';
import { verifyPassword } from '../auth/passwords';

const { auditLog, devices, refreshTokens, userKeys, users } = schema;

/**
 * PRIV-3: deletes the account. After the password check, one transaction signs out every device,
 * destroys the user's data key (crypto-shredding: every encrypted row and file becomes unreadable
 * at once) and marks the user `deleting`; the `delete_account` job then removes rows and files.
 * Returns false when the account was already being deleted.
 */
export async function deleteAccount(
  db: Database,
  userId: string,
  password: string,
  meta: RequestMeta,
): Promise<boolean> {
  const [user] = await withUser(db, userId, (tx) =>
    tx
      .select({ passwordHash: users.passwordHash, status: users.status })
      .from(users)
      .where(eq(users.id, userId)),
  );
  if (!user) throw new AppError('NOT_FOUND');
  // A wrong password is 403, not 401: clients treat 401 as an expired session and sign out.
  if (!(await verifyPassword(user.passwordHash, password))) {
    await db.insert(auditLog).values({
      userId,
      actor: 'user',
      action: 'delete_account_denied',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    throw new AppError('FORBIDDEN', 'The password is not correct');
  }

  return withUser(db, userId, async (tx) => {
    const [locked] = await tx
      .select({ status: users.status })
      .from(users)
      .where(eq(users.id, userId))
      .for('update');
    if (!locked || locked.status === 'deleting') return false;

    const now = new Date();
    await tx.update(users).set({ status: 'deleting', deletedAt: now }).where(eq(users.id, userId));
    await tx.update(devices).set({ revokedAt: now }).where(isNull(devices.revokedAt));
    await tx
      .update(refreshTokens)
      .set({ revokedAt: now })
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
    await tx.delete(userKeys).where(eq(userKeys.userId, userId));
    await appendOutboxEvent(tx, { type: 'account.deletion_requested', userId });
    await tx.insert(auditLog).values({
      userId,
      actor: 'user',
      action: 'delete_account',
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return true;
  });
}
