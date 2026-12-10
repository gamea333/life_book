import { hash, verify } from '@node-rs/argon2';
import { dictionary } from '@zxcvbn-ts/language-common';
import { AppError } from '@lifebook/shared';

/** Argon2id (library default) at 64 MiB × 3 iterations (docs/SPEC.md Phase 1.3). */
const ARGON2_OPTIONS = { memoryCost: 64 * 1024, timeCost: 3, parallelism: 1 };

const COMMON_PASSWORDS = new Set(dictionary['passwords-common'].map((p) => p.toLowerCase()));

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

/**
 * Verifies a password. When there is no stored hash (unknown email, OAuth-only account) it still
 * runs a full Argon2 verification against a dummy hash, so both paths take the same time.
 */
export async function verifyPassword(
  storedHash: string | null,
  password: string,
): Promise<boolean> {
  const target = storedHash ?? (await dummyHash());
  const ok = await verify(target, password).catch(() => false);
  return storedHash !== null && ok;
}

let dummy: Promise<string> | undefined;
function dummyHash(): Promise<string> {
  dummy ??= hash('lifebook-timing-equaliser', ARGON2_OPTIONS);
  return dummy;
}

/** Rules beyond length (enforced by the shared Zod schema). Throws VALIDATION_FAILED. */
export function assertPasswordAllowed(password: string, field: string, email?: string): void {
  const lower = password.toLowerCase();
  const emailLocal = email?.split('@')[0]?.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) {
    throw new AppError('VALIDATION_FAILED', 'Password is too common', [
      { path: field, message: 'This password is too common. Choose a less predictable one.' },
    ]);
  }
  if (emailLocal && emailLocal.length >= 4 && lower.includes(emailLocal)) {
    throw new AppError('VALIDATION_FAILED', 'Password contains the email address', [
      { path: field, message: 'Password must not contain your email address.' },
    ]);
  }
}
