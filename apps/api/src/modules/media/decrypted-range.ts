import { decryptRange, planRange, type MediaHeader } from '@lifebook/crypto';
import type { ObjectStore } from '@lifebook/storage';

/** About 4 MiB of plaintext per storage read: seeks stay cheap, memory stays flat. */
const CHUNKS_PER_READ = 64;

export interface EncryptedObject {
  store: ObjectStore;
  storageKey: string;
  assetId: string;
  mediaKey: Buffer;
  header: MediaHeader;
}

/**
 * Plaintext bytes `start`..`end` (inclusive) of an encrypted media object, a few chunks at a time:
 * only the ciphertext covering the range is fetched, and every chunk is authenticated before
 * any of its bytes are yielded (docs/SPEC.md Section 14.4).
 */
export async function* decryptedRange(
  { store, storageKey, assetId, mediaKey, header }: EncryptedObject,
  start: number,
  end: number,
): AsyncGenerator<Buffer> {
  let position = start;
  while (position <= end) {
    const lastChunk = Math.floor(position / header.chunkSize) + CHUNKS_PER_READ - 1;
    const batchEnd = Math.min(end, (lastChunk + 1) * header.chunkSize - 1);
    const plan = planRange(header, position, batchEnd);
    const sealed = await store.getObjectRange(storageKey, plan.cipherStart, plan.cipherEnd);
    if (!sealed) throw new Error('A stored media file is missing');
    yield decryptRange(mediaKey, assetId, header, plan, sealed);
    position = batchEnd + 1;
  }
}
