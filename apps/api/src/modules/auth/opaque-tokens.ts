import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random token for refresh / email links. Only its SHA-256 hash is stored. */
export function generateOpaqueToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashOpaqueToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
