import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { KEY_BYTES } from './aead';

/**
 * Versioned key-encryption keys. The current version wraps new DEKs; older versions stay
 * available to unwrap until every DEK has been re-wrapped. Never serializes key bytes.
 */
export class Keyring {
  declare private readonly keys: ReadonlyMap<number, Buffer>;

  constructor(
    keys: ReadonlyMap<number, Buffer>,
    readonly currentVersion: number,
  ) {
    for (const [version, key] of keys) {
      if (!Number.isInteger(version) || version < 1)
        throw new TypeError('KEK versions are positive integers');
      if (key.length !== KEY_BYTES)
        throw new TypeError(`KEK v${version} must be ${KEY_BYTES} bytes`);
    }
    if (!keys.has(currentVersion))
      throw new TypeError(`current KEK v${currentVersion} is not loaded`);
    // Non-enumerable (not #private) so log redaction, which copies objects, cannot throw on it.
    Object.defineProperty(this, 'keys', { value: keys, enumerable: false });
  }

  get current(): Buffer {
    return this.get(this.currentVersion);
  }

  get(version: number): Buffer {
    const key = this.keys.get(version);
    if (!key) throw new Error(`KEK v${version} is not loaded`);
    return key;
  }

  get versions(): number[] {
    return [...this.keys.keys()].sort((a, b) => a - b);
  }

  toJSON(): string {
    return `[Keyring current=v${this.currentVersion} versions=${this.versions.join(',')}]`;
  }

  [inspect.custom](): string {
    return this.toJSON();
  }
}

const KEK_VAR = /^KEK_V(\d+)(_PATH)?$/;

/**
 * Loads KEKs from env (docs/SPEC.md Section 24): `KEK_CURRENT_VERSION`, plus for each version either
 * `KEK_V<n>_PATH` (file with base64 key; production) or `KEK_V<n>` (base64 value; local development).
 */
export function loadKeyringFromEnv(env: Record<string, string | undefined> = process.env): Keyring {
  const current = Number(env.KEK_CURRENT_VERSION);
  if (!Number.isInteger(current) || current < 1) {
    throw new TypeError('KEK_CURRENT_VERSION must be a positive integer');
  }

  const keys = new Map<number, Buffer>();
  for (const [name, value] of Object.entries(env)) {
    const match = KEK_VAR.exec(name);
    if (!match?.[1] || !value) continue;
    const version = Number(match[1]);
    const base64 = match[2] ? readFileSync(value, 'utf8') : value;
    const key = Buffer.from(base64.trim(), 'base64');
    if (key.length !== KEY_BYTES) throw new TypeError(`${name} must decode to ${KEY_BYTES} bytes`);
    keys.set(version, key);
  }
  return new Keyring(keys, current);
}
