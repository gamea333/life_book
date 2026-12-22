import { schema, type Transaction } from '@lifebook/db';
import { AppError, type MeResponse, type UpdateMeRequest } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { MINIMUM_SUPPORTED_CLIENT } from '../../lib/minimum-client';

const { users } = schema;

/** Must run inside withUser(userId). */
export async function getMe(tx: Transaction, userId: string): Promise<MeResponse> {
  const [user] = await tx.select().from(users).where(eq(users.id, userId));
  if (!user) throw new AppError('NOT_FOUND');
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    timezone: user.timezone,
    locale: user.locale,
    emailVerified: user.emailVerifiedAt !== null,
    hasPassword: user.passwordHash !== null,
    aiConsent: user.aiConsent,
    demoExpiresAt: user.demoExpiresAt?.toISOString() ?? null,
    minimumSupportedClient: MINIMUM_SUPPORTED_CLIENT,
    createdAt: user.createdAt.toISOString(),
  };
}

/** Changing the timezone only affects future entries and rollups (scenario A8). */
export async function updateMe(
  tx: Transaction,
  userId: string,
  changes: UpdateMeRequest,
): Promise<MeResponse> {
  await tx.update(users).set(changes).where(eq(users.id, userId));
  return getMe(tx, userId);
}
