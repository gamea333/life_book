import sodium from 'libsodium-wrappers-sumo';

/**
 * Client-side end-to-end encryption for locked diaries (docs/SPEC.md Section 14.7).
 * Runs in the browser and React Native; the server only ever sees ciphertext and KDF params.
 */

export interface LockParams {
  algorithm: 'argon2id';
  salt: Uint8Array;
  opsLimit: number;
  memLimit: number;
}

/** Argon2id cost: 3 passes over 64 MiB (above OWASP's minimum) while staying usable on phones. */
export const LOCK_OPS_LIMIT = 3;
export const LOCK_MEM_LIMIT = 64 * 1024 * 1024;

const LOCKED_V1 = 0x01;

export async function createLockParams(): Promise<LockParams> {
  await sodium.ready;
  return {
    algorithm: 'argon2id',
    salt: sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES),
    opsLimit: LOCK_OPS_LIMIT,
    memLimit: LOCK_MEM_LIMIT,
  };
}

/** Derives the diary key from a passphrase. A forgotten passphrase means the data is unrecoverable. */
export async function deriveLockedDiaryKey(
  passphrase: string,
  params: LockParams,
): Promise<Uint8Array> {
  await sodium.ready;
  // Params arrive from the server as JSON, so check at runtime despite the static type.
  if ((params.algorithm as string) !== 'argon2id') throw new TypeError('unsupported KDF');
  return sodium.crypto_pwhash(
    sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES,
    passphrase,
    params.salt,
    params.opsLimit,
    params.memLimit,
    sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
}

/** XChaCha20-Poly1305: `version(1) | nonce(24) | ciphertext+tag`. `aad` binds context (e.g. entry id). */
export async function encryptLocked(
  key: Uint8Array,
  plaintext: Uint8Array | string,
  aad: string,
): Promise<Uint8Array> {
  await sodium.ready;
  const version = Uint8Array.of(LOCKED_V1);
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const sealed = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    plaintext,
    aadWithVersion(version, aad),
    null,
    nonce,
    key,
  );
  const out = new Uint8Array(1 + nonce.length + sealed.length);
  out.set(version, 0);
  out.set(nonce, 1);
  out.set(sealed, 1 + nonce.length);
  return out;
}

/** Throws if the key (passphrase) is wrong or the data/context was tampered with. */
export async function decryptLocked(
  key: Uint8Array,
  data: Uint8Array,
  aad: string,
): Promise<Uint8Array> {
  await sodium.ready;
  const nonceEnd = 1 + sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES;
  if (data.length < nonceEnd || data[0] !== LOCKED_V1) throw new Error('Decryption failed');
  try {
    return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
      null,
      data.subarray(nonceEnd),
      aadWithVersion(data.subarray(0, 1), aad),
      data.subarray(1, nonceEnd),
      key,
    );
  } catch {
    throw new Error('Decryption failed');
  }
}

function aadWithVersion(version: Uint8Array, aad: string): Uint8Array {
  const context = sodium.from_string(aad);
  const out = new Uint8Array(version.length + context.length);
  out.set(version, 0);
  out.set(context, version.length);
  return out;
}

/** secretstream encryptor for locked media: authenticated, ordered chunks with an explicit final tag. */
export async function createLockedStreamEncryptor(key: Uint8Array) {
  await sodium.ready;
  const { state, header } = sodium.crypto_secretstream_xchacha20poly1305_init_push(key);
  return {
    header,
    push(chunk: Uint8Array, isLast: boolean): Uint8Array {
      const tag = isLast
        ? sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL
        : sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE;
      return sodium.crypto_secretstream_xchacha20poly1305_push(state, chunk, null, tag);
    },
  };
}

export async function createLockedStreamDecryptor(key: Uint8Array, header: Uint8Array) {
  await sodium.ready;
  const state = sodium.crypto_secretstream_xchacha20poly1305_init_pull(header, key);
  let finished = false;
  return {
    /** Decrypts the next chunk. Throws on tampering, reordering, or data after the final chunk. */
    pull(chunk: Uint8Array): { plaintext: Uint8Array; isLast: boolean } {
      if (finished) throw new Error('Decryption failed');
      const result = sodium.crypto_secretstream_xchacha20poly1305_pull(state, chunk, null);
      if (!result) throw new Error('Decryption failed');
      finished = result.tag === sodium.crypto_secretstream_xchacha20poly1305_TAG_FINAL;
      return { plaintext: result.message, isLast: finished };
    },
    /** True once the final chunk has been verified; a stream that never finishes was truncated. */
    get finished() {
      return finished;
    },
  };
}
