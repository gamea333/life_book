import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keyedFingerprint } from './fingerprint';
import { generateKey } from './keys';

describe('keyedFingerprint', () => {
  it('is deterministic per key and differs across keys', () => {
    const key = generateKey();
    expect(keyedFingerprint(key, 'hello')).toBe(keyedFingerprint(key, Buffer.from('hello')));
    expect(keyedFingerprint(key, 'hello')).not.toBe(keyedFingerprint(key, 'hello!'));
    expect(keyedFingerprint(generateKey(), 'hello')).not.toBe(keyedFingerprint(key, 'hello'));
  });

  it('is not a plain hash of the input', () => {
    const plain = createHash('sha256').update('ok').digest('base64url');
    expect(keyedFingerprint(generateKey(), 'ok')).not.toBe(plain);
  });
});
