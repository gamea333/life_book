import { schema, type Transaction } from '@lifebook/db';
import { AppError, type SettingsResponse, type UpdateSettingsRequest } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import type { RequestMeta } from '../auth/auth.service';

const { auditLog, users } = schema;

/** Must run inside withUser(userId). */
export async function getSettings(tx: Transaction, userId: string): Promise<SettingsResponse> {
  const [user] = await tx
    .select({ aiConsent: users.aiConsent, aiConsentAt: users.aiConsentAt })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new AppError('NOT_FOUND');
  return {
    aiConsent: user.aiConsent,
    aiConsentAt: user.aiConsent ? (user.aiConsentAt?.toISOString() ?? null) : null,
  };
}

/**
 * PRIV-1: turns AI processing on or off for the whole account. Every change is audited. Withdrawn
 * consent applies to jobs already queued too: the AI Gateway checks it on every call, so only
 * local processing runs from then on (scenario I9).
 */
export async function updateSettings(
  tx: Transaction,
  userId: string,
  { aiConsent }: UpdateSettingsRequest,
  meta: RequestMeta,
): Promise<SettingsResponse> {
  const current = await getSettings(tx, userId);
  if (current.aiConsent === aiConsent) return current;
  await tx
    .update(users)
    .set({ aiConsent, aiConsentAt: aiConsent ? new Date() : null })
    .where(eq(users.id, userId));
  await tx.insert(auditLog).values({
    userId,
    actor: 'user',
    action: aiConsent ? 'ai_consent_granted' : 'ai_consent_withdrawn',
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return getSettings(tx, userId);
}
