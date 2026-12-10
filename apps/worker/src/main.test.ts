import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const workerRoot = fileURLToPath(new URL('..', import.meta.url));

describe('worker process', () => {
  it('exits with a clear message when env is invalid', () => {
    const result = spawnSync('pnpm', ['exec', 'tsx', 'src/main.ts'], {
      cwd: workerRoot,
      env: { PATH: process.env.PATH, REDIS_URL: 'not a url' },
      encoding: 'utf8',
      timeout: 20_000,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Invalid environment configuration');
    expect(result.stderr).toContain('REDIS_URL');
  });
});
