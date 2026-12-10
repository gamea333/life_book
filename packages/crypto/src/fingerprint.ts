import { createHmac, hkdfSync } from 'node:crypto';
import { KEY_BYTES } from './aead';

/**
 * Keyed fingerprint (HMAC-SHA-256) for change detection and de-duplication, e.g. `entries.content_hash`.
 * A plain SHA-256 of diary text would let anyone with database access confirm guesses of short
 * entries; keying it with a per-user secret prevents that. The HMAC key is derived from the given
 * purpose key with HKDF so the AES key itself is never reused for a second algorithm.
 */
export function keyedFingerprint(purposeKey: Uint8Array, data: Uint8Array | string): string {
  const macKey = Buffer.from(
    hkdfSync('sha256', purposeKey, Buffer.alloc(0), 'lifebook/fingerprint/v1', KEY_BYTES),
  );
  try {
    return createHmac('sha256', macKey).update(data).digest('base64url');
  } finally {
    macKey.fill(0);
  }
}
