import { UserKeyNotFoundError } from './errors';
import type { Keyring } from './keyring';
import { deriveUserDataKeys, generateKey, unwrapDek, wrapDek, type UserDataKeys } from './keys';
import { TtlCache } from './ttl-cache';

/** Shape of a `user_keys` row. */
export interface StoredUserKey {
  wrappedDek: Buffer;
  kekVersion: number;
  dekVersion: number;
}

export type LoadUserKey = (userId: string) => Promise<StoredUserKey | null>;

export interface KeyServiceOptions {
  keyring: Keyring;
  loadUserKey: LoadUserKey;
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
  now?: () => number;
}

/**
 * Envelope-encryption key service (docs/SPEC.md Section 14.2).
 * Holds unwrapped per-user subkeys in a short-lived in-process cache. Raw DEK bytes are zeroed
 * right after subkeys are derived. Cached subkeys are not zeroed on eviction because callers
 * may still hold them mid-operation; they are released to the GC instead.
 */
export class KeyService {
  readonly #keyring: Keyring;
  readonly #load: LoadUserKey;
  readonly #cache: TtlCache<string, UserDataKeys>;
  readonly #inflight = new Map<string, Promise<UserDataKeys>>();

  constructor({
    keyring,
    loadUserKey,
    cacheTtlMs = 5 * 60_000,
    cacheMaxEntries = 1_000,
    now,
  }: KeyServiceOptions) {
    this.#keyring = keyring;
    this.#load = loadUserKey;
    this.#cache = new TtlCache(cacheMaxEntries, cacheTtlMs, now);
  }

  /** Generates a new DEK for a user. The caller persists `stored` in `user_keys` (same transaction as the user). */
  createUserKey(userId: string): { stored: StoredUserKey; keys: UserDataKeys } {
    const dekVersion = 1;
    const dek = generateKey();
    try {
      const stored: StoredUserKey = {
        wrappedDek: wrapDek(this.#keyring.current, dek, { userId, dekVersion }),
        kekVersion: this.#keyring.currentVersion,
        dekVersion,
      };
      const keys = deriveUserDataKeys(dek, dekVersion);
      this.#cache.set(userId, keys);
      return { stored, keys };
    } finally {
      dek.fill(0);
    }
  }

  /** Returns the user's subkeys, unwrapping (and caching) on a miss. Concurrent misses share one load. */
  async getUserKeys(userId: string): Promise<UserDataKeys> {
    const cached = this.#cache.get(userId);
    if (cached) return cached;

    let pending = this.#inflight.get(userId);
    if (!pending) {
      pending = this.#loadAndUnwrap(userId).finally(() => this.#inflight.delete(userId));
      this.#inflight.set(userId, pending);
    }
    return pending;
  }

  /** Re-wraps a stored DEK under the current KEK. The DEK itself (and all data) is unchanged. */
  rewrap(userId: string, stored: StoredUserKey): StoredUserKey {
    if (stored.kekVersion === this.#keyring.currentVersion) return stored;
    const context = { userId, dekVersion: stored.dekVersion };
    const dek = unwrapDek(this.#keyring.get(stored.kekVersion), stored.wrappedDek, context);
    try {
      return {
        wrappedDek: wrapDek(this.#keyring.current, dek, context),
        kekVersion: this.#keyring.currentVersion,
        dekVersion: stored.dekVersion,
      };
    } finally {
      dek.fill(0);
    }
  }

  /** Drops cached keys, e.g. immediately after account deletion. */
  evict(userId: string): void {
    this.#cache.delete(userId);
  }

  async #loadAndUnwrap(userId: string): Promise<UserDataKeys> {
    const stored = await this.#load(userId);
    if (!stored) throw new UserKeyNotFoundError();

    const dek = unwrapDek(this.#keyring.get(stored.kekVersion), stored.wrappedDek, {
      userId,
      dekVersion: stored.dekVersion,
    });
    try {
      const keys = deriveUserDataKeys(dek, stored.dekVersion);
      this.#cache.set(userId, keys);
      return keys;
    } finally {
      dek.fill(0);
    }
  }
}
