/**
 * Load test (docs/SPEC.md Phase 1.16): 100 requests a second for five minutes against the built
 * API on throwaway containers, with the real rate limits. k6 runs in Docker, so nothing needs
 * installing. LOAD_DURATION=30s makes a quick run.
 *
 *   pnpm build && pnpm --filter @lifebook/api load-test
 */
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThrowawayStack } from './throwaway-stack';

const logs = mkdtempSync(join(tmpdir(), 'lifebook-load-'));
const stack = new ThrowawayStack(join(logs, 'load'));

try {
  await stack.start();
  const k6 = spawn(
    'docker',
    [
      ...['run', '--rm', '-v', `${import.meta.dirname}/load:/load:ro`],
      ...['-e', 'API_URL=http://host.docker.internal:54000'],
      ...['-e', `DURATION=${process.env.LOAD_DURATION ?? '5m'}`],
      ...['grafana/k6', 'run', '--quiet', '/load/mixed-use.js'],
    ],
    { stdio: 'inherit' },
  );
  process.exitCode = await new Promise<number>((done) =>
    k6.once('exit', (code) => {
      done(code ?? 1);
    }),
  );
} finally {
  await stack.stop();
  console.log(`API and worker logs: ${logs}`);
}
