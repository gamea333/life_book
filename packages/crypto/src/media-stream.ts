import { randomBytes } from 'node:crypto';
import { Transform, type TransformCallback } from 'node:stream';
import { GCM_NONCE_BYTES, GCM_TAG_BYTES, openGcm, sealGcm } from './aead';
import { DecryptionError } from './errors';

/**
 * Chunked AEAD for media objects (docs/SPEC.md Section 14.4).
 *
 * Object layout: header | chunk0 | chunk1 | ... where every chunk is AES-256-GCM sealed
 * (`ciphertext || tag`) with nonce = baseNonce XOR chunkIndex and AAD = `{assetId}|{index}|{isLast}`.
 * Reordering, truncation, extension or moving chunks between assets all fail authentication,
 * and any plaintext byte range can be decrypted by fetching only the chunks that cover it.
 */

const MAGIC = Buffer.from('LBKM', 'ascii');
const FORMAT_V1 = 1;
export const MEDIA_HEADER_BYTES = MAGIC.length + 1 + 4 + GCM_NONCE_BYTES + 8; // 29
export const DEFAULT_CHUNK_SIZE = 64 * 1024;

export interface MediaHeader {
  chunkSize: number;
  baseNonce: Buffer;
  plaintextSize: number;
}

export function encodeMediaHeader({ chunkSize, baseNonce, plaintextSize }: MediaHeader): Buffer {
  const header = Buffer.alloc(MEDIA_HEADER_BYTES);
  MAGIC.copy(header, 0);
  header.writeUInt8(FORMAT_V1, 4);
  header.writeUInt32BE(chunkSize, 5);
  baseNonce.copy(header, 9);
  header.writeBigUInt64BE(BigInt(plaintextSize), 9 + GCM_NONCE_BYTES);
  return header;
}

export function parseMediaHeader(bytes: Uint8Array): MediaHeader {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    buf.length < MEDIA_HEADER_BYTES ||
    !buf.subarray(0, 4).equals(MAGIC) ||
    buf[4] !== FORMAT_V1
  ) {
    throw new DecryptionError();
  }
  const chunkSize = buf.readUInt32BE(5);
  const plaintextSize = Number(buf.readBigUInt64BE(9 + GCM_NONCE_BYTES));
  if (chunkSize === 0 || !Number.isSafeInteger(plaintextSize)) throw new DecryptionError();
  return {
    chunkSize,
    baseNonce: Buffer.from(buf.subarray(9, 9 + GCM_NONCE_BYTES)),
    plaintextSize,
  };
}

/** Number of chunks; an empty object still has one (empty, last) chunk so truncation is detectable. */
export function chunkCount({
  chunkSize,
  plaintextSize,
}: Pick<MediaHeader, 'chunkSize' | 'plaintextSize'>): number {
  return Math.max(1, Math.ceil(plaintextSize / chunkSize));
}

export function encryptedSize(header: Pick<MediaHeader, 'chunkSize' | 'plaintextSize'>): number {
  return MEDIA_HEADER_BYTES + header.plaintextSize + chunkCount(header) * GCM_TAG_BYTES;
}

function chunkNonce(baseNonce: Buffer, index: number): Buffer {
  const nonce = Buffer.from(baseNonce);
  const tail = nonce.readUInt32BE(GCM_NONCE_BYTES - 4);
  nonce.writeUInt32BE((tail ^ index) >>> 0, GCM_NONCE_BYTES - 4);
  return nonce;
}

function chunkAad(assetId: string, index: number, isLast: boolean): Buffer {
  return Buffer.from(`${assetId}|${index}|${isLast ? 1 : 0}`, 'utf8');
}

function plaintextChunkLength(header: MediaHeader, index: number): number {
  const count = chunkCount(header);
  if (index < count - 1) return header.chunkSize;
  return header.plaintextSize - (count - 1) * header.chunkSize;
}

function sealChunk(
  key: Uint8Array,
  assetId: string,
  header: MediaHeader,
  index: number,
  plaintext: Uint8Array,
) {
  const isLast = index === chunkCount(header) - 1;
  return sealGcm(
    key,
    chunkNonce(header.baseNonce, index),
    plaintext,
    chunkAad(assetId, index, isLast),
  );
}

function openChunk(
  key: Uint8Array,
  assetId: string,
  header: MediaHeader,
  index: number,
  sealed: Uint8Array,
) {
  const isLast = index === chunkCount(header) - 1;
  return openGcm(
    key,
    chunkNonce(header.baseNonce, index),
    sealed,
    chunkAad(assetId, index, isLast),
  );
}

export interface EncryptStreamOptions {
  key: Uint8Array;
  assetId: string;
  /** Exact plaintext length; required up front so the last chunk can be marked and the header written. */
  plaintextSize: number;
  chunkSize?: number;
}

/** Transform: plaintext bytes in, encrypted object bytes (header + chunks) out. */
export function createEncryptStream({
  key,
  assetId,
  plaintextSize,
  chunkSize = DEFAULT_CHUNK_SIZE,
}: EncryptStreamOptions): Transform {
  if (!Number.isSafeInteger(plaintextSize) || plaintextSize < 0)
    throw new TypeError('invalid plaintextSize');
  const header: MediaHeader = { chunkSize, baseNonce: randomBytes(GCM_NONCE_BYTES), plaintextSize };
  const total = chunkCount(header);
  let pending: Buffer = Buffer.alloc(0);
  let index = 0;
  let seen = 0;

  return new Transform({
    construct(callback) {
      this.push(encodeMediaHeader(header));
      callback();
    },
    transform(data: Buffer, _encoding, callback: TransformCallback) {
      seen += data.length;
      if (seen > plaintextSize) {
        callback(new Error('stream is longer than declared plaintextSize'));
        return;
      }
      pending = pending.length ? Buffer.concat([pending, data]) : data;
      while (pending.length >= chunkSize && index < total) {
        this.push(sealChunk(key, assetId, header, index++, pending.subarray(0, chunkSize)));
        pending = pending.subarray(chunkSize);
      }
      callback();
    },
    flush(callback: TransformCallback) {
      if (seen !== plaintextSize) {
        callback(new Error('stream is shorter than declared plaintextSize'));
        return;
      }
      if (index < total) this.push(sealChunk(key, assetId, header, index++, pending));
      callback();
    },
  });
}

export interface DecryptStreamOptions {
  key: Uint8Array;
  assetId: string;
}

/** Transform: full encrypted object in, plaintext out. Fails on any tampering or truncation. */
export function createDecryptStream({ key, assetId }: DecryptStreamOptions): Transform {
  let header: MediaHeader | undefined;
  let pending: Buffer = Buffer.alloc(0);
  let index = 0;

  const sealedLength = (h: MediaHeader, i: number) => plaintextChunkLength(h, i) + GCM_TAG_BYTES;

  return new Transform({
    transform(data: Buffer, _encoding, callback: TransformCallback) {
      pending = pending.length ? Buffer.concat([pending, data]) : data;
      try {
        if (!header) {
          if (pending.length < MEDIA_HEADER_BYTES) {
            callback();
            return;
          }
          header = parseMediaHeader(pending.subarray(0, MEDIA_HEADER_BYTES));
          pending = pending.subarray(MEDIA_HEADER_BYTES);
        }
        const total = chunkCount(header);
        while (index < total && pending.length >= sealedLength(header, index)) {
          const length = sealedLength(header, index);
          this.push(openChunk(key, assetId, header, index++, pending.subarray(0, length)));
          pending = pending.subarray(length);
        }
        if (index === total && pending.length > 0) throw new DecryptionError();
        callback();
      } catch (error) {
        callback(error as Error);
      }
    },
    flush(callback: TransformCallback) {
      const complete = header !== undefined && index === chunkCount(header) && pending.length === 0;
      callback(complete ? null : new DecryptionError());
    },
  });
}

export interface RangePlan {
  firstChunk: number;
  lastChunk: number;
  /** Inclusive byte offsets of the encrypted object to fetch (e.g. an S3 `Range: bytes=start-end`). */
  cipherStart: number;
  cipherEnd: number;
  /** Where the requested bytes sit inside the decrypted chunks. */
  sliceStart: number;
  sliceEnd: number;
}

/** Maps an inclusive plaintext byte range to the encrypted bytes that must be fetched. */
export function planRange(header: MediaHeader, start: number, end: number): RangePlan {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start) {
    throw new RangeError('invalid range');
  }
  if (end >= header.plaintextSize) throw new RangeError('range exceeds plaintext size');

  const sealedChunkSize = header.chunkSize + GCM_TAG_BYTES;
  const firstChunk = Math.floor(start / header.chunkSize);
  const lastChunk = Math.floor(end / header.chunkSize);
  const cipherStart = MEDIA_HEADER_BYTES + firstChunk * sealedChunkSize;
  const cipherEnd =
    MEDIA_HEADER_BYTES +
    lastChunk * sealedChunkSize +
    plaintextChunkLength(header, lastChunk) +
    GCM_TAG_BYTES -
    1;
  const sliceStart = start - firstChunk * header.chunkSize;
  return {
    firstChunk,
    lastChunk,
    cipherStart,
    cipherEnd,
    sliceStart,
    sliceEnd: sliceStart + (end - start),
  };
}

/** Decrypts the bytes fetched for a RangePlan and returns exactly the requested plaintext range. */
export function decryptRange(
  key: Uint8Array,
  assetId: string,
  header: MediaHeader,
  plan: RangePlan,
  cipherBytes: Uint8Array,
): Buffer {
  if (cipherBytes.length !== plan.cipherEnd - plan.cipherStart + 1) throw new DecryptionError();
  const parts: Buffer[] = [];
  let offset = 0;
  for (let index = plan.firstChunk; index <= plan.lastChunk; index++) {
    const length = plaintextChunkLength(header, index) + GCM_TAG_BYTES;
    parts.push(
      openChunk(key, assetId, header, index, cipherBytes.subarray(offset, offset + length)),
    );
    offset += length;
  }
  return Buffer.concat(parts).subarray(plan.sliceStart, plan.sliceEnd + 1);
}
