import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createLogger } from '@lifebook/observability';
import { describe, expect, it, vi } from 'vitest';
import { DecryptionError, UserKeyNotFoundError } from './errors';
import { decryptFieldText, encryptField } from './field';
import { KeyService, type StoredUserKey } from './key-service';
import { Keyring } from './keyring';
import { generateKey } from './keys';

function keyringOf(current: number, keys: Record<number, Buffer>): Keyring {
  return new Keyring(new Map(Object.entries(keys).map(([v, k]) => [Number(v), k])), current);
}

/** In-memory stand-in for the user_keys table. */
function memoryStore() {
  const rows = new Map<string, StoredUserKey>();
  const load = vi.fn((userId: string) => Promise.resolve(rows.get(userId) ?? null));
  return { rows, load };
}

describe('KeyService', () => {
  const kek1 = generateKey();

  it('creates a key that can be loaded back by another process', async () => {
    const store = memoryStore();
    const userId = randomUUID();
    const { stored, keys } = new KeyService({
      keyring: keyringOf(1, { 1: kek1 }),
      loadUserKey: store.load,
    }).createUserKey(userId);
    store.rows.set(userId, stored);

    const other = new KeyService({ keyring: keyringOf(1, { 1: kek1 }), loadUserKey: store.load });
    expect((await other.getUserKeys(userId)).content.equals(keys.content)).toBe(true);
    expect(stored).toMatchObject({ kekVersion: 1, dekVersion: 1 });
  });

  it('caches unwrapped keys and shares concurrent loads', async () => {
    const store = memoryStore();
    const userId = randomUUID();
    store.rows.set(
      userId,
      new KeyService({ keyring: keyringOf(1, { 1: kek1 }), loadUserKey: store.load }).createUserKey(
        userId,
      ).stored,
    );
    const service = new KeyService({ keyring: keyringOf(1, { 1: kek1 }), loadUserKey: store.load });

    await Promise.all([
      service.getUserKeys(userId),
      service.getUserKeys(userId),
      service.getUserKeys(userId),
    ]);
    await service.getUserKeys(userId);
    expect(store.load).toHaveBeenCalledTimes(1);
  });

  it('expires cached keys after the TTL', async () => {
    const store = memoryStore();
    const userId = randomUUID();
    let now = 0;
    const service = new KeyService({
      keyring: keyringOf(1, { 1: kek1 }),
      loadUserKey: store.load,
      cacheTtlMs: 1_000,
      now: () => now,
    });
    store.rows.set(userId, service.createUserKey(userId).stored);
    service.evict(userId);

    await service.getUserKeys(userId);
    now = 999;
    await service.getUserKeys(userId);
    now = 2_000;
    await service.getUserKeys(userId);
    expect(store.load).toHaveBeenCalledTimes(2);
  });

  it('throws UserKeyNotFoundError once the key row is deleted (crypto-shredding)', async () => {
    const store = memoryStore();
    const userId = randomUUID();
    const service = new KeyService({ keyring: keyringOf(1, { 1: kek1 }), loadUserKey: store.load });
    store.rows.set(userId, service.createUserKey(userId).stored);

    store.rows.delete(userId);
    service.evict(userId);
    await expect(service.getUserKeys(userId)).rejects.toThrow(UserKeyNotFoundError);
  });

  it('KEK rotation re-wraps every DEK and old data still decrypts', async () => {
    const store = memoryStore();
    const kek2 = generateKey();
    const before = new KeyService({ keyring: keyringOf(1, { 1: kek1 }), loadUserKey: store.load });

    const users = Array.from({ length: 5 }, () => randomUUID());
    const ciphertexts = new Map<string, Buffer>();
    for (const userId of users) {
      const { stored, keys } = before.createUserKey(userId);
      store.rows.set(userId, stored);
      ciphertexts.set(
        userId,
        encryptField(keys.content, `diary of ${userId}`, {
          table: 'entries',
          column: 'content_enc',
          rowId: userId,
          userId,
        }),
      );
    }

    // Rotation job: v2 becomes current, v1 stays loaded while re-wrapping.
    const rotating = new KeyService({
      keyring: keyringOf(2, { 1: kek1, 2: kek2 }),
      loadUserKey: store.load,
    });
    for (const [userId, stored] of store.rows)
      store.rows.set(userId, rotating.rewrap(userId, stored));
    expect([...store.rows.values()].every((row) => row.kekVersion === 2)).toBe(true);

    // After rotation, v1 is retired entirely.
    const after = new KeyService({ keyring: keyringOf(2, { 2: kek2 }), loadUserKey: store.load });
    for (const userId of users) {
      const keys = await after.getUserKeys(userId);
      const context = { table: 'entries', column: 'content_enc', rowId: userId, userId };
      expect(
        decryptFieldText(keys.content, ciphertexts.get(userId) ?? Buffer.alloc(0), context),
      ).toBe(`diary of ${userId}`);
    }
  });

  it('rewrap is a no-op for keys already on the current KEK', () => {
    const service = new KeyService({
      keyring: keyringOf(1, { 1: kek1 }),
      loadUserKey: memoryStore().load,
    });
    const userId = randomUUID();
    const { stored } = service.createUserKey(userId);
    expect(service.rewrap(userId, stored)).toBe(stored);
  });

  it('refuses a DEK row copied onto another user', async () => {
    const store = memoryStore();
    const service = new KeyService({ keyring: keyringOf(1, { 1: kek1 }), loadUserKey: store.load });
    const victim = randomUUID();
    const attacker = randomUUID();
    store.rows.set(attacker, service.createUserKey(victim).stored);
    await expect(service.getUserKeys(attacker)).rejects.toThrow(DecryptionError);
  });

  it('never leaks key material into logs', async () => {
    const lines: string[] = [];
    const logger = createLogger(
      { service: 'test', level: 'trace' },
      new Writable({
        write(chunk: Buffer, _enc, cb) {
          lines.push(chunk.toString());
          cb();
        },
      }),
    );
    const store = memoryStore();
    const keyring = keyringOf(1, { 1: kek1 });
    const service = new KeyService({ keyring, loadUserKey: store.load });
    const userId = randomUUID();
    const { stored, keys } = service.createUserKey(userId);
    store.rows.set(userId, stored);

    let error: unknown;
    try {
      await new KeyService({
        keyring: keyringOf(1, { 1: generateKey() }),
        loadUserKey: store.load,
      }).getUserKeys(userId);
    } catch (e) {
      error = e;
    }

    // Things a careless developer might log.
    logger.info({ keyring, keys, userKeys: keys, service, err: error }, 'key debug');
    logger.error({ err: error }, 'unwrap failed');

    const output = lines.join('');
    const secrets = [kek1, keys.content, keys.ai, keys.media];
    for (const secret of secrets) {
      for (const encoding of ['hex', 'base64'] as const) {
        expect(output).not.toContain(secret.toString(encoding));
      }
      expect(output).not.toContain(JSON.stringify([...secret]).slice(1, -1));
    }
  });
});
