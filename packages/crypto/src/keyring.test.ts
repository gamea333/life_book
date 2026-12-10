import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateKey } from './keys';
import { loadKeyringFromEnv } from './keyring';

describe('loadKeyringFromEnv', () => {
  it('loads keys from values and files', () => {
    const v1 = generateKey();
    const v2 = generateKey();
    const file = join(mkdtempSync(join(tmpdir(), 'kek-')), 'kek_v2');
    writeFileSync(file, `${v2.toString('base64')}\n`);

    const keyring = loadKeyringFromEnv({
      KEK_CURRENT_VERSION: '2',
      KEK_V1: v1.toString('base64'),
      KEK_V2_PATH: file,
    });

    expect(keyring.currentVersion).toBe(2);
    expect(keyring.versions).toEqual([1, 2]);
    expect(keyring.get(1).equals(v1)).toBe(true);
    expect(keyring.current.equals(v2)).toBe(true);
  });

  it('fails fast on a missing current key or a wrong-length key', () => {
    const v1 = generateKey().toString('base64');
    expect(() => loadKeyringFromEnv({ KEK_CURRENT_VERSION: '2', KEK_V1: v1 })).toThrow(/v2/);
    expect(() => loadKeyringFromEnv({ KEK_CURRENT_VERSION: '1', KEK_V1: 'c2hvcnQ=' })).toThrow(
      /32 bytes/,
    );
    expect(() => loadKeyringFromEnv({ KEK_V1: v1 })).toThrow(/KEK_CURRENT_VERSION/);
  });

  it('never serializes key bytes', () => {
    const v1 = generateKey();
    const keyring = loadKeyringFromEnv({ KEK_CURRENT_VERSION: '1', KEK_V1: v1.toString('base64') });
    expect(JSON.stringify(keyring)).not.toContain(v1.toString('base64'));
  });
});
