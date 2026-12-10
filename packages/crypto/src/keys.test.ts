import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { DecryptionError } from './errors';
import { deriveUserDataKeys, generateKey, unwrapDek, wrapDek } from './keys';

describe('user data keys', () => {
  it('derives distinct, deterministic purpose subkeys', () => {
    const dek = generateKey();
    const a = deriveUserDataKeys(dek, 1);
    const b = deriveUserDataKeys(dek, 1);

    expect(a.content.equals(b.content)).toBe(true);
    expect(new Set([a.content, a.ai, a.media, dek].map((k) => k.toString('hex'))).size).toBe(4);
  });

  it('never serializes key bytes', () => {
    const keys = deriveUserDataKeys(generateKey(), 1);
    const hex = keys.content.toString('hex');
    expect(JSON.stringify({ keys })).not.toContain(hex);
    expect(inspect(keys)).toBe('[UserDataKeys v1]');
  });
});

describe('DEK wrapping', () => {
  const kek = generateKey();
  const context = { userId: randomUUID(), dekVersion: 1 };

  it('round-trips', () => {
    const dek = generateKey();
    expect(unwrapDek(kek, wrapDek(kek, dek, context), context).equals(dek)).toBe(true);
  });

  it('is bound to the user, DEK version and KEK', () => {
    const wrapped = wrapDek(kek, generateKey(), context);
    expect(() => unwrapDek(kek, wrapped, { ...context, userId: randomUUID() })).toThrow(
      DecryptionError,
    );
    expect(() => unwrapDek(kek, wrapped, { ...context, dekVersion: 2 })).toThrow(DecryptionError);
    expect(() => unwrapDek(generateKey(), wrapped, context)).toThrow(DecryptionError);
  });
});
