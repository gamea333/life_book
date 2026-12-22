import { beginAccountDeletion, schema, withUser, type Database } from '@lifebook/db';
import { AppError } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import type { RequestMeta } from '../auth/auth.service';
import { verifyPassword } from '../auth/passwords';

const { auditLog, users } = schema;

/**
 * PRIV-3: deletes the account after checking the password (see beginAccountDeletion). Guests have
 * no password, so for them being signed in is enough (DEMO-4).
 * Returns false when the account was already being deleted.
 */
export async function deleteAccount(
  db: Database,
  userId: string,
  password: string | undefined,
  meta: RequestMeta,
): Promise<boolean> {
  const [user] = await withUser(db, userId, (tx) =>
    tx
      .select({ passwordHash: users.passwordHash, isDemo: users.isDemo })
      .from(users)
      .where(eq(users.id, userId)),
  );
  if (!user) throw new AppError('NOT_FOUND');
  // A wrong password is 403, not 401: clients treat 401 as an expired session and sign out.
  if (!user.isDemo && !(await verifyPassword(user.passwordHash, password ?? ''))) {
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
    if (!(await beginAccountDeletion(tx, userId, new Date()))) return false;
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
