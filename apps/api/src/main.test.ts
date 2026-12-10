import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const apiRoot = fileURLToPath(new URL('..', import.meta.url));

describe('api process', () => {
  it('exits with a clear message when env is invalid', () => {
    const result = spawnSync('pnpm', ['exec', 'tsx', 'src/main.ts'], {
      cwd: apiRoot,
      env: { PATH: process.env.PATH, PORT: 'not-a-port', APP_URL: 'nope' },
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid environment configuration');
    for (const key of ['PORT', 'APP_URL', 'DATABASE_URL', 'REDIS_URL']) {
      expect(result.stderr).toContain(key);
    }
  });
});
