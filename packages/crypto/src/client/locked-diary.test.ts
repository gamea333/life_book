import { describe, expect, it } from 'vitest';
import {
  createLockedStreamDecryptor,
  createLockedStreamEncryptor,
  createLockParams,
  decryptLocked,
  deriveLockedDiaryKey,
  encryptLocked,
} from './locked-diary';

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

describe('locked diaries (client-side E2E)', () => {
  it('derives the same key from the same passphrase and params only', async () => {
    const params = await createLockParams();
    const a = await deriveLockedDiaryKey('correct horse battery staple', params);
    const b = await deriveLockedDiaryKey('correct horse battery staple', params);
    const wrong = await deriveLockedDiaryKey('wrong passphrase', params);
    const otherSalt = await deriveLockedDiaryKey(
      'correct horse battery staple',
      await createLockParams(),
    );

    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(a).equals(Buffer.from(wrong))).toBe(false);
    expect(Buffer.from(a).equals(Buffer.from(otherSalt))).toBe(false);
    // Four Argon2 derivations: about 5 s on a loaded CI runner, over the 5 s default.
  }, 30_000);

  it('round-trips content and rejects the wrong passphrase, context or tampering', async () => {
    const params = await createLockParams();
    const key = await deriveLockedDiaryKey('my passphrase', params);
    const sealed = await encryptLocked(key, 'only I can read this', 'entry:123');

    expect(text(await decryptLocked(key, sealed, 'entry:123'))).toBe('only I can read this');
    await expect(
      decryptLocked(await deriveLockedDiaryKey('guess', params), sealed, 'entry:123'),
    ).rejects.toThrow();
    await expect(decryptLocked(key, sealed, 'entry:456')).rejects.toThrow();
    const tampered = Uint8Array.from(sealed);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    await expect(decryptLocked(key, tampered, 'entry:123')).rejects.toThrow();
  });

  it('streams media chunks and detects reordering and truncation', async () => {
    const key = await deriveLockedDiaryKey('pw', await createLockParams());
    const chunks = ['first', 'second', 'third'].map((s) => new TextEncoder().encode(s));
    const encryptor = await createLockedStreamEncryptor(key);
    const sealed = chunks.map((chunk, i) => encryptor.push(chunk, i === chunks.length - 1));

    const decryptor = await createLockedStreamDecryptor(key, encryptor.header);
    const out = sealed.map((chunk) => decryptor.pull(chunk));
    expect(out.map((o) => text(o.plaintext))).toEqual(['first', 'second', 'third']);
    expect(decryptor.finished).toBe(true);

    const reordered = await createLockedStreamDecryptor(key, encryptor.header);
    expect(() => reordered.pull(sealed[1] ?? new Uint8Array())).toThrow();

    const truncated = await createLockedStreamDecryptor(key, encryptor.header);
    truncated.pull(sealed[0] ?? new Uint8Array());
    truncated.pull(sealed[1] ?? new Uint8Array());
    expect(truncated.finished).toBe(false);
  });
});
