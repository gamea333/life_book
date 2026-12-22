/**
 * Failure drill (docs/SPEC.md Phase 1.16): people keep writing while the worker, Redis, Postgres
 * and the API are killed one after another. Afterwards every entry the API accepted must be
 * stored once with its latest text, analysed and indexed once, with no job left over.
 *
 *   pnpm build && pnpm --filter @lifebook/api drill
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { API_URL, startGuest, ThrowawayStack, until } from './throwaway-stack';

const WRITERS = 8;
const DOWN_MS = 4_000;
const BETWEEN_MS = 5_000;

const logs = mkdtempSync(join(tmpdir(), 'lifebook-drill-'));
const stack = new ThrowawayStack(join(logs, 'drill'));
let writing = true;
let refused = 0;
/** What the API confirmed: entry id to its last accepted version. */
const accepted = new Map<string, number>();

/** Writes and edits like an autosaving client: every failed save is sent again until accepted. */
async function writer(index: number): Promise<void> {
  const address = `198.51.100.${String(index + 1)}`;
  const { token, diaryId } = await startGuest(address);
  const save = async (id: string, text: string, version?: number): Promise<void> => {
    for (;;) {
      const res = await fetch(`${API_URL}/v1/entries/${id}`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': address,
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          diaryId,
          type: 'text',
          entryDate: new Date().toISOString().slice(0, 10),
          recordedAt: new Date().toISOString(),
          tzOffsetMinutes: 330,
          content: {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
          },
          ...(version !== undefined && { version }),
        }),
        signal: AbortSignal.timeout(10_000),
      }).catch(() => null);
      if (res?.ok) {
        accepted.set(id, ((await res.json()) as { version: number }).version);
        return;
      }
      if (res && res.status < 500) throw new Error(`Save refused: ${await res.text()}`);
      refused += 1;
      await sleep(300);
    }
  };
  // A guest may keep 60 entries.
  for (let n = 0; writing && n < 55; n++) {
    const id = randomUUID();
    await save(id, `Entry ${String(n)} by writer ${String(index)}.`);
    await sleep(300);
    await save(id, `Entry ${String(n)} by writer ${String(index)}, edited.`, accepted.get(id));
    await sleep(300);
  }
}

async function outage(name: string, down: () => Promise<unknown>, up: () => unknown) {
  await sleep(BETWEEN_MS);
  const before = accepted.size;
  await down();
  await sleep(DOWN_MS);
  const during = accepted.size - before;
  await up();
  await stack.untilReady();
  console.log(
    `${name} killed for ${String(DOWN_MS / 1000)} s: ${String(during)} new entries saved meanwhile`,
  );
}

async function main() {
  await stack.start();
  const writers = Promise.all(Array.from({ length: WRITERS }, (_, i) => writer(i)));
  // A writer's failure ends the drill at `await writers`, not as an unhandled rejection.
  writers.catch(() => undefined);
  for (const app of ['worker', 'api'] as const) {
    await outage(
      app,
      () => stack.killApp(app),
      () => {
        stack.startApp(app);
      },
    );
  }
  for (const name of ['redis', 'postgres'] as const) {
    await outage(
      name,
      () => stack.killContainer(name),
      () => stack.startContainer(name),
    );
  }
  await sleep(BETWEEN_MS);
  writing = false;
  await writers;

  const one = async (sql: string) => Number(await stack.query(sql));
  const unfinished = `SELECT count(*) FROM entries e
    LEFT JOIN entry_insights i ON i.entry_id = e.id AND i.source_hash = e.content_hash
    WHERE i.entry_id IS NULL OR NOT EXISTS (SELECT 1 FROM chunks c WHERE c.entry_id = e.id)`;
  try {
    const done = async () => (await one(unfinished)) === 0;
    await until('every entry to be analysed and indexed', done, 45);
  } catch (error) {
    console.error(
      await stack.query(
        `SELECT 'unfinished', e.id, e.version, e.updated_at, i.entry_id IS NOT NULL,
           i.source_hash = e.content_hash, i.stale,
           (SELECT count(*) FROM chunks c WHERE c.entry_id = e.id)
         FROM entries e LEFT JOIN entry_insights i ON i.entry_id = e.id
         WHERE e.id IN (${unfinished.replace('count(*)', 'e.id')}) ORDER BY e.updated_at LIMIT 10`,
      ),
      await stack.query(
        'SELECT job_name, status, error_code, count(*) FROM jobs_log GROUP BY 1, 2, 3',
      ),
      `unfinished: ${await stack.query(unfinished)}`,
      `unpublished: ${await stack.query('SELECT count(*) FROM outbox WHERE published_at IS NULL')}`,
    );
    throw error;
  }
  await until(
    'the outbox to empty',
    async () => (await one('SELECT count(*) FROM outbox WHERE published_at IS NULL')) === 0,
  );

  const stored = new Map(
    (await stack.query('SELECT id, version FROM entries'))
      .split('\n')
      .map((line) => line.split('|') as [string, string]),
  );
  const lost = [...accepted].filter(([id, version]) => Number(stored.get(id)) !== version);
  const duplicates = await one(
    'SELECT count(*) FROM (SELECT entry_id, source, ordinal FROM chunks GROUP BY 1, 2, 3 HAVING count(*) > 1) d',
  );
  const failed = await one(`SELECT count(*) FROM jobs_log WHERE status = 'failed'`);
  console.log(
    `${String(accepted.size)} entries accepted, ${String(refused)} saves tried again, ` +
      `${String(stored.size)} stored, ${String(lost.length)} lost or outdated, ` +
      `${String(duplicates)} duplicated, ${String(failed)} jobs given up`,
  );
  if (lost.length > 0 || stored.size !== accepted.size || duplicates > 0 || failed > 0) {
    throw new Error('Work was lost or repeated');
  }
}

try {
  await main();
  console.log('Drill passed');
} catch (error) {
  console.error(`Drill failed (logs in ${logs}):`, error);
  process.exitCode = 1;
} finally {
  writing = false;
  await stack.stop();
}
