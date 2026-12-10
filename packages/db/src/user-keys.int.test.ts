import { randomUUID } from 'node:crypto';
import { decryptFieldText, encryptField, generateKey, Keyring, KeyService } from '@lifebook/crypto';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { createDatabase } from './client';
import { userKeys, users } from './schema';
import { countKeysNotOnKek, createUserKeyLoader, rewrapAllUserKeys } from './user-keys';
import { isolatedDatabase } from '../test/isolated-database';

const urls = await isolatedDatabase();

const owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
const app = createDatabase({ url: urls.appUrl, maxConnections: 2 });

afterAll(async () => {
  await Promise.all([owner.close(), app.close()]);
});

const keyring = (current: number, keys: Record<number, Buffer>) =>
  new Keyring(new Map(Object.entries(keys).map(([v, k]) => [Number(v), k])), current);

describe('user keys in Postgres', () => {
  it('KEK rotation re-wraps all stored DEKs; data written before rotation still decrypts', async () => {
    const kek1 = generateKey();
    const kek2 = generateKey();
    const v1 = new KeyService({
      keyring: keyring(1, { 1: kek1 }),
      loadUserKey: createUserKeyLoader(app.db),
    });

    const written: { userId: string; ciphertext: Buffer }[] = [];
    for (let i = 0; i < 3; i++) {
      const [user] = await owner.db
        .insert(users)
        .values({ email: `${randomUUID()}@test.dev`, displayName: 'Rotation' })
        .returning({ id: users.id });
      const userId = user?.id ?? '';
      const { stored, keys } = v1.createUserKey(userId);
      await owner.db.insert(userKeys).values({ userId, ...stored });
      const context = { table: 'entries', column: 'content_enc', rowId: userId, userId };
      written.push({ userId, ciphertext: encryptField(keys.content, `page ${i}`, context) });
    }

    const rotating = new KeyService({
      keyring: keyring(2, { 1: kek1, 2: kek2 }),
      loadUserKey: createUserKeyLoader(app.db),
    });
    // Batch size 2 forces the keyset pagination over several pages.
    expect(await rewrapAllUserKeys(owner.db, rotating, 2, 2)).toBe(3);
    expect(await countKeysNotOnKek(owner.db, 2)).toBe(0);
    expect(await rewrapAllUserKeys(owner.db, rotating, 2, 2)).toBe(0);

    // A process that only has KEK v2, reading through RLS as the app role.
    const v2Only = new KeyService({
      keyring: keyring(2, { 2: kek2 }),
      loadUserKey: createUserKeyLoader(app.db),
    });
    for (const [i, { userId, ciphertext }] of written.entries()) {
      const keys = await v2Only.getUserKeys(userId);
      const context = { table: 'entries', column: 'content_enc', rowId: userId, userId };
      expect(decryptFieldText(keys.content, ciphertext, context)).toBe(`page ${i}`);
    }
  });

  it('returns null for a user without a key row (crypto-shredded)', async () => {
    const [user] = await owner.db
      .insert(users)
      .values({ email: `${randomUUID()}@test.dev`, displayName: 'Shredded' })
      .returning({ id: users.id });
    await owner.db.delete(userKeys).where(eq(userKeys.userId, user?.id ?? ''));
    expect(await createUserKeyLoader(app.db)(user?.id ?? '')).toBeNull();
  });
});
