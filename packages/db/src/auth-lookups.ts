import { sql } from 'drizzle-orm';
import type { Database } from './client';

/** Wrappers over the pre-authentication SECURITY DEFINER functions (migrations 0002, 0015). */

export interface LoginCandidate {
  id: string;
  passwordHash: string | null;
  emailVerifiedAt: Date | null;
  status: 'active' | 'disabled' | 'deleting';
}

export interface RefreshTokenRecord {
  id: string;
  userId: string;
  deviceId: string;
  familyId: string;
  expiresAt: Date;
  usedAt: Date | null;
  revokedAt: Date | null;
}

export interface EmailTokenRecord {
  id: string;
  userId: string;
  expiresAt: Date;
  usedAt: Date | null;
}

const toDate = (value: unknown): Date | null => (value == null ? null : new Date(value as string));

export async function findUserByEmail(db: Database, email: string): Promise<LoginCandidate | null> {
  const { rows } = await db.execute(sql`SELECT * FROM auth_find_user_by_email(${email})`);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id as string,
    passwordHash: (row.password_hash as string | null) ?? null,
    emailVerifiedAt: toDate(row.email_verified_at),
    status: row.status as LoginCandidate['status'],
  };
}

/** The user this Google account signs in to, if it was used here before. */
export async function findUserByGoogle(
  db: Database,
  subject: string,
): Promise<Pick<LoginCandidate, 'id' | 'status'> | null> {
  const { rows } = await db.execute(
    sql`SELECT * FROM auth_find_user_by_oauth('google', ${subject})`,
  );
  const row = rows[0];
  if (!row) return null;
  return { id: row.id as string, status: row.status as LoginCandidate['status'] };
}

export async function findRefreshToken(
  db: Database,
  tokenHash: Buffer,
): Promise<RefreshTokenRecord | null> {
  const { rows } = await db.execute(sql`SELECT * FROM auth_find_refresh_token(${tokenHash})`);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id as string,
    userId: row.user_id as string,
    deviceId: row.device_id as string,
    familyId: row.family_id as string,
    expiresAt: toDate(row.expires_at) ?? new Date(0),
    usedAt: toDate(row.used_at),
    revokedAt: toDate(row.revoked_at),
  };
}

export async function findEmailToken(
  db: Database,
  tokenHash: Buffer,
  purpose: 'verify' | 'reset',
): Promise<EmailTokenRecord | null> {
  const { rows } = await db.execute(
    sql`SELECT * FROM auth_find_email_token(${tokenHash}, ${purpose})`,
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id as string,
    userId: row.user_id as string,
    expiresAt: toDate(row.expires_at) ?? new Date(0),
    usedAt: toDate(row.used_at),
  };
}
