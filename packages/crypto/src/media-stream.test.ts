import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GCM_TAG_BYTES } from './aead';
import { generateKey } from './keys';
import {
  createDecryptStream,
  createEncryptStream,
  decryptRange,
  DEFAULT_CHUNK_SIZE,
  encryptedSize,
  MEDIA_HEADER_BYTES,
  parseMediaHeader,
  planRange,
} from './media-stream';

const key = generateKey();
const KiB = 1024;

async function collect(source: Readable, transform: NodeJS.ReadWriteStream): Promise<Buffer> {
  const out: Buffer[] = [];
  await pipeline(source, transform, async (chunks: AsyncIterable<Buffer>) => {
    for await (const chunk of chunks) out.push(chunk);
  });
  return Buffer.concat(out);
}

/** Feeds data in odd-sized pieces so chunk boundaries never line up with writes. */
function readableOf(data: Buffer, pieceSize = 7_919): Readable {
  return Readable.from(
    (function* () {
      for (let i = 0; i < data.length; i += pieceSize) yield data.subarray(i, i + pieceSize);
    })(),
  );
}

const encrypt = (plaintext: Buffer, assetId: string, chunkSize?: number) =>
  collect(
    readableOf(plaintext),
    createEncryptStream({
      key,
      assetId,
      plaintextSize: plaintext.length,
      ...(chunkSize && { chunkSize }),
    }),
  );

const decrypt = (ciphertext: Buffer, assetId: string) =>
  collect(readableOf(ciphertext), createDecryptStream({ key, assetId }));

describe('media stream encryption', () => {
  it.each([0, 1, 64 * KiB, 64 * KiB + 1, 50 * KiB * KiB])('round-trips %i bytes', async (size) => {
    const assetId = randomUUID();
    const plaintext = randomBytes(size);
    const ciphertext = await encrypt(plaintext, assetId);

    expect(ciphertext.length).toBe(
      encryptedSize({ chunkSize: DEFAULT_CHUNK_SIZE, plaintextSize: size }),
    );
    expect((await decrypt(ciphertext, assetId)).equals(plaintext)).toBe(true);
  });

  it('hides container signatures (no ftyp / OggS in output)', async () => {
    const fakeMp4 = Buffer.concat([
      Buffer.from('\0\0\0\x20ftypisom'),
      Buffer.from('OggS'),
      randomBytes(1000),
    ]);
    const ciphertext = await encrypt(fakeMp4, randomUUID());
    expect(ciphertext.subarray(0, 4).toString()).toBe('LBKM');
    expect(ciphertext.includes(Buffer.from('ftyp'))).toBe(false);
    expect(ciphertext.includes(Buffer.from('OggS'))).toBe(false);
  });

  describe('tampering', () => {
    const assetId = randomUUID();
    const plaintext = randomBytes(5 * 1024 + 100);
    const chunkSize = 1024; // 6 chunks
    const sealed = chunkSize + GCM_TAG_BYTES;
    const chunkAt = (buf: Buffer, i: number) =>
      buf.subarray(MEDIA_HEADER_BYTES + i * sealed, MEDIA_HEADER_BYTES + (i + 1) * sealed);

    it('rejects a flipped byte in header, chunk body and tag', async () => {
      const ciphertext = await encrypt(plaintext, assetId, chunkSize);
      for (const position of [
        5,
        10,
        MEDIA_HEADER_BYTES + 3,
        MEDIA_HEADER_BYTES + sealed - 1,
        ciphertext.length - 1,
      ]) {
        const tampered = Buffer.from(ciphertext);
        tampered[position] = (tampered[position] ?? 0) ^ 0xff;
        await expect(decrypt(tampered, assetId)).rejects.toThrow();
      }
    });

    it('rejects reordered chunks', async () => {
      const ciphertext = await encrypt(plaintext, assetId, chunkSize);
      const header = ciphertext.subarray(0, MEDIA_HEADER_BYTES);
      const rest = ciphertext.subarray(MEDIA_HEADER_BYTES + 2 * sealed);
      const swapped = Buffer.concat([header, chunkAt(ciphertext, 1), chunkAt(ciphertext, 0), rest]);
      await expect(decrypt(swapped, assetId)).rejects.toThrow();
    });

    it('rejects truncation (dropping the last chunk or the tail of it)', async () => {
      const ciphertext = await encrypt(plaintext, assetId, chunkSize);
      const withoutLast = ciphertext.subarray(0, MEDIA_HEADER_BYTES + 5 * sealed);
      await expect(decrypt(withoutLast, assetId)).rejects.toThrow();
      await expect(
        decrypt(ciphertext.subarray(0, ciphertext.length - 1), assetId),
      ).rejects.toThrow();
    });

    it('rejects a header that claims fewer chunks (last-chunk flag mismatch)', async () => {
      const ciphertext = await encrypt(plaintext, assetId, chunkSize);
      const forged = Buffer.from(ciphertext.subarray(0, MEDIA_HEADER_BYTES + 3 * sealed));
      forged.writeBigUInt64BE(BigInt(3 * chunkSize), MEDIA_HEADER_BYTES - 8);
      await expect(decrypt(forged, assetId)).rejects.toThrow();
    });

    it('rejects appended data and chunks from another asset', async () => {
      const ciphertext = await encrypt(plaintext, assetId, chunkSize);
      await expect(
        decrypt(Buffer.concat([ciphertext, Buffer.from('x')]), assetId),
      ).rejects.toThrow();
      await expect(decrypt(ciphertext, randomUUID())).rejects.toThrow();
    });
  });

  it('rejects input that does not match the declared size', async () => {
    const assetId = randomUUID();
    const tooShort = collect(
      readableOf(randomBytes(10)),
      createEncryptStream({ key, assetId, plaintextSize: 11 }),
    );
    const tooLong = collect(
      readableOf(randomBytes(12)),
      createEncryptStream({ key, assetId, plaintextSize: 11 }),
    );
    await expect(tooShort).rejects.toThrow(/shorter/);
    await expect(tooLong).rejects.toThrow(/longer/);
  });
});

describe('range decryption', () => {
  it('returns exactly the requested plaintext bytes for any range (property)', async () => {
    const assetId = randomUUID();
    const chunkSize = 4 * KiB;
    const plaintext = randomBytes(10 * chunkSize + 123);
    const ciphertext = await encrypt(plaintext, assetId, chunkSize);
    const header = parseMediaHeader(ciphertext.subarray(0, MEDIA_HEADER_BYTES));

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: plaintext.length - 1 }),
        fc.integer({ min: 0, max: plaintext.length - 1 }),
        (a, b) => {
          const [start, end] = a <= b ? [a, b] : [b, a];
          const plan = planRange(header, start, end);
          const fetched = ciphertext.subarray(plan.cipherStart, plan.cipherEnd + 1);
          const result = decryptRange(key, assetId, header, plan, fetched);
          expect(result.equals(plaintext.subarray(start, end + 1))).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });

  it('only fetches the chunks covering the range', async () => {
    const header = {
      chunkSize: 64 * KiB,
      baseNonce: randomBytes(12),
      plaintextSize: 10 * 64 * KiB,
    };
    const plan = planRange(header, 64 * KiB + 10, 64 * KiB + 20);
    expect(plan.firstChunk).toBe(1);
    expect(plan.lastChunk).toBe(1);
    expect(plan.cipherEnd - plan.cipherStart + 1).toBe(64 * KiB + GCM_TAG_BYTES);
  });

  it('rejects out-of-bounds ranges', () => {
    const header = { chunkSize: 1024, baseNonce: randomBytes(12), plaintextSize: 100 };
    expect(() => planRange(header, 0, 100)).toThrow(RangeError);
    expect(() => planRange(header, 5, 4)).toThrow(RangeError);
  });
});
