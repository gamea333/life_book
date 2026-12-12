import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream';
import { createEncryptStream, DEFAULT_CHUNK_SIZE, encryptedSize } from '@lifebook/crypto';
import type { ObjectStore } from '@lifebook/storage';

export interface StoredObject {
  /** Size of the stored (encrypted) object. */
  sizeBytes: number;
  chunkSize: number;
}

/**
 * Encrypts a file in 64 KiB authenticated chunks (docs/SPEC.md Section 14.4) while uploading it,
 * so neither the plaintext nor the ciphertext is ever held whole in memory or on disk twice.
 * `assetId` is bound into every chunk, so the object only decrypts as that asset.
 */
export async function storeEncrypted(
  store: ObjectStore,
  {
    key,
    assetId,
    objectKey,
    file,
  }: { key: Buffer; assetId: string; objectKey: string; file: string },
): Promise<StoredObject> {
  const { size } = await stat(file);
  const source = createReadStream(file);
  const encrypt = createEncryptStream({ key, assetId, plaintextSize: size });
  pipeline(source, encrypt, () => undefined);
  await store.putStream(objectKey, encrypt, 'application/octet-stream');
  return {
    sizeBytes: encryptedSize({ chunkSize: DEFAULT_CHUNK_SIZE, plaintextSize: size }),
    chunkSize: DEFAULT_CHUNK_SIZE,
  };
}
