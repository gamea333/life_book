import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { DecryptionError } from './errors';
import {
  decryptField,
  decryptFieldText,
  decryptJson,
  encryptField,
  encryptJson,
  type FieldContext,
} from './field';
import { generateKey } from './keys';

const key = generateKey();
const context: FieldContext = {
  table: 'entries',
  column: 'content_enc',
  rowId: randomUUID(),
  userId: randomUUID(),
};

describe('field encryption', () => {
  it.each([0, 1, 64 * 1024, 64 * 1024 + 1])('round-trips %i bytes', (size) => {
    const plaintext = randomBytes(size);
    expect(
      decryptField(key, encryptField(key, plaintext, context), context).equals(plaintext),
    ).toBe(true);
  });

  it('round-trips text and JSON', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', text: 'आज जिम गया 💪' }] };
    expect(decryptFieldText(key, encryptField(key, 'hello', context), context)).toBe('hello');
    expect(decryptJson(key, encryptJson(key, doc, context), context)).toEqual(doc);
  });

  it('uses a fresh nonce every time', () => {
    expect(encryptField(key, 'same', context).equals(encryptField(key, 'same', context))).toBe(
      false,
    );
  });

  it('does not contain the plaintext', () => {
    const blob = encryptField(key, 'my secret diary page', context);
    expect(blob.includes(Buffer.from('my secret diary page'))).toBe(false);
  });

  it('detects a flipped bit anywhere in the blob', () => {
    const blob = encryptField(key, 'hello world', context);
    for (let i = 0; i < blob.length; i++) {
      const tampered = Buffer.from(blob);
      tampered[i] = (tampered[i] ?? 0) ^ 0x01;
      expect(() => decryptField(key, tampered, context)).toThrow(DecryptionError);
    }
  });

  it.each<[string, Partial<FieldContext>]>([
    ['another row', { rowId: randomUUID() }],
    ['another user', { userId: randomUUID() }],
    ['another column', { column: 'note_enc' }],
    ['another table', { table: 'diaries' }],
  ])('rejects ciphertext moved to %s', (_name, change) => {
    const blob = encryptField(key, 'hello', context);
    expect(() => decryptField(key, blob, { ...context, ...change })).toThrow(DecryptionError);
  });

  it('rejects the wrong key, truncated blobs and unknown versions', () => {
    const blob = encryptField(key, 'hello', context);
    expect(() => decryptField(generateKey(), blob, context)).toThrow(DecryptionError);
    expect(() => decryptField(key, blob.subarray(0, 20), context)).toThrow(DecryptionError);
    const otherVersion = Buffer.from(blob);
    otherVersion[0] = 0x02;
    expect(() => decryptField(key, otherVersion, context)).toThrow(DecryptionError);
  });

  it('rejects ambiguous context parts', () => {
    expect(() => encryptField(key, 'x', { ...context, rowId: 'a|b' })).toThrow(TypeError);
  });
});
