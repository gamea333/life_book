import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { DecryptionError } from './errors';

export const KEY_BYTES = 32;
export const GCM_NONCE_BYTES = 12;
export const GCM_TAG_BYTES = 16;

function assertKey(key: Uint8Array): void {
  if (key.length !== KEY_BYTES) throw new TypeError(`key must be ${KEY_BYTES} bytes`);
}

/** AES-256-GCM. Returns `ciphertext || tag`. */
export function sealGcm(
  key: Uint8Array,
  nonce: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Buffer {
  assertKey(key);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: GCM_TAG_BYTES });
  cipher.setAAD(aad);
  return Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
}

/** Inverse of sealGcm. Throws DecryptionError on any tampering or wrong key/AAD. */
export function openGcm(
  key: Uint8Array,
  nonce: Uint8Array,
  sealed: Uint8Array,
  aad: Uint8Array,
): Buffer {
  assertKey(key);
  if (sealed.length < GCM_TAG_BYTES) throw new DecryptionError();
  const tagStart = sealed.length - GCM_TAG_BYTES;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: GCM_TAG_BYTES });
    decipher.setAAD(aad);
    decipher.setAuthTag(sealed.subarray(tagStart));
    return Buffer.concat([decipher.update(sealed.subarray(0, tagStart)), decipher.final()]);
  } catch {
    throw new DecryptionError();
  }
}

const BLOB_V1 = 0x01;
const BLOB_HEADER_BYTES = 1 + GCM_NONCE_BYTES;

/**
 * Versioned blob: `version(1) | nonce(12) | ciphertext | tag(16)` (docs/SPEC.md Section 14.3).
 * The version byte is authenticated together with the caller's AAD.
 */
export function encryptBlob(key: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Buffer {
  const version = Buffer.of(BLOB_V1);
  const nonce = randomBytes(GCM_NONCE_BYTES);
  const sealed = sealGcm(key, nonce, plaintext, Buffer.concat([version, aad]));
  return Buffer.concat([version, nonce, sealed]);
}

export function decryptBlob(key: Uint8Array, blob: Uint8Array, aad: Uint8Array): Buffer {
  if (blob.length < BLOB_HEADER_BYTES + GCM_TAG_BYTES || blob[0] !== BLOB_V1) {
    throw new DecryptionError();
  }
  const version = blob.subarray(0, 1);
  const nonce = blob.subarray(1, BLOB_HEADER_BYTES);
  return openGcm(key, nonce, blob.subarray(BLOB_HEADER_BYTES), Buffer.concat([version, aad]));
}
