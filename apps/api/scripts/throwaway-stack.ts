/**
 * The built API and worker with their own Postgres, Redis and S3 server in throwaway containers,
 * for the load test and the failure drill. Nothing is shared with the development services, and
 * AI answers are always fake. Build first: `pnpm build`.
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const REPO = resolve(import.meta.dirname, '../../..');
const PORTS = { postgres: 55432, redis: 56379, s3: 58333, api: 54000 };

export const API_URL = `http://127.0.0.1:${String(PORTS.api)}`;
export type Container = 'postgres' | 'redis' | 's3';
export type App = 'api' | 'worker';

const container = (name: Container) => `lifebook-throwaway-${name}`;
const docker = async (...args: string[]) => (await run('docker', args)).stdout.trim();

export async function until(what: string, check: () => Promise<boolean>, seconds = 60) {
  const deadline = Date.now() + seconds * 1000;
  while (!(await check().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(250);
  }
}

export class ThrowawayStack {
  readonly #apps = new Map<App, ChildProcess>();
  readonly #env: Record<string, string>;

  /** `logPrefix`: each app's output goes to `<logPrefix>-<app>.log`. */
  constructor(private readonly logPrefix: string) {
    const db = (user: string) =>
      `postgresql://${user}:throwaway@127.0.0.1:${String(PORTS.postgres)}/lifebook`;
    this.#env = {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      NODE_ENV: 'production',
      LOG_LEVEL: 'warn',
      PORT: String(PORTS.api),
      APP_URL: 'http://localhost:3100',
      // Callers name their own address, as a proxy would, so the real rate limits apply to each.
      TRUST_PROXY_HOPS: '1',
      DATABASE_OWNER_URL: db('postgres'),
      DATABASE_URL: db('lifebook_app'),
      SET_APP_ROLE_LOGIN: 'true',
      REDIS_URL: `redis://127.0.0.1:${String(PORTS.redis)}`,
      S3_ENDPOINT: `http://127.0.0.1:${String(PORTS.s3)}`,
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'throwaway',
      S3_ACCESS_KEY_ID: 'lifebook',
      S3_SECRET_ACCESS_KEY: 'lifebook-dev-secret',
      GUEST_DEMO: 'true',
      GUEST_MAX_ACCOUNTS: '100000',
      TEXT_ANALYSIS_DELAY_SECONDS: '1',
      AI_MODE: 'fake',
      EMBEDDING_MODE: 'local',
      KEK_CURRENT_VERSION: '1',
      KEK_V1: randomBytes(32).toString('base64'),
      JWT_PRIVATE_KEY: Buffer.from(
        generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
      ).toString('base64'),
      SMTP_URL: 'smtp://127.0.0.1:2525',
      EMAIL_FROM: 'Lifebook <no-reply@lifebook.invalid>',
    };
  }

  async start(): Promise<void> {
    await this.#removeContainers();
    const publish = (port: number, inside: number) => [
      '-p',
      `127.0.0.1:${String(port)}:${String(inside)}`,
    ];
    await docker(
      ...['run', '-d', '--name', container('postgres'), ...publish(PORTS.postgres, 5432)],
      ...['-e', 'POSTGRES_PASSWORD=throwaway', '-e', 'POSTGRES_DB=lifebook'],
      'pgvector/pgvector:pg18',
    );
    await docker(
      ...['run', '-d', '--name', container('redis'), ...publish(PORTS.redis, 6379)],
      ...['redis:7-alpine', 'redis-server', '--appendonly', 'yes'],
    );
    await docker(
      ...['run', '-d', '--name', container('s3'), ...publish(PORTS.s3, 8333)],
      ...['-v', `${REPO}/infra/docker/seaweedfs/s3.json:/etc/seaweedfs/s3.json:ro`],
      ...['chrislusf/seaweedfs:4.57', 'server', '-dir=/data', '-s3'],
      '-s3.config=/etc/seaweedfs/s3.json',
    );
    await until('postgres', async () => {
      // Over TCP: the image's first start listens only on its socket while it sets itself up.
      await docker('exec', container('postgres'), 'pg_isready', '-h', '127.0.0.1');
      return true;
    });
    await until('storage', async () => (await fetch(this.#env.S3_ENDPOINT ?? '')).status === 403);
    await this.#script('packages/db', 'src/migrate-cli.ts');
    await this.#script('packages/storage', 'src/setup-cli.ts');
    this.startApp('worker');
    this.startApp('api');
    await this.untilReady();
  }

  startApp(app: App): void {
    const child = spawn('node', ['dist/main.js'], {
      cwd: resolve(REPO, 'apps', app),
      env: this.#env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = createWriteStream(`${this.logPrefix}-${app}.log`, { flags: 'a' });
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    this.#apps.set(app, child);
  }

  /** Stops an app the hard way, as a crash or a lost machine would. */
  async killApp(app: App): Promise<void> {
    const child = this.#apps.get(app);
    if (child?.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await gone;
  }

  killContainer = (name: Container) => docker('kill', container(name));
  startContainer = (name: Container) => docker('start', container(name));

  untilReady = () =>
    until('the API', async () => (await fetch(`${API_URL}/readyz`)).status === 200);

  /** One value from the database, read as its owner (past row-level security). */
  async query(sql: string): Promise<string> {
    const psql = ['psql', '-U', 'postgres', '-d', 'lifebook', '-At', '-c', sql];
    return docker('exec', container('postgres'), ...psql);
  }

  async stop(): Promise<void> {
    await Promise.all([this.killApp('api'), this.killApp('worker')]);
    await this.#removeContainers();
  }

  async #script(workspace: string, file: string) {
    const cwd = resolve(REPO, workspace);
    await run('pnpm', ['exec', 'tsx', file], { cwd, env: this.#env });
  }

  async #removeContainers() {
    const names = (['postgres', 'redis', 's3'] as const).map(container);
    await run('docker', ['rm', '-f', '-v', ...names]).catch(() => undefined);
  }
}

/** Signs in a new guest who agreed to AI, from an address of their own. */
export async function startGuest(address: string): Promise<{ token: string; diaryId: string }> {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': address };
  const res = await fetch(`${API_URL}/v1/auth/guest`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      timezone: 'Asia/Kolkata',
      aiConsent: true,
      device: { name: 'Drill', platform: 'android' },
    }),
  });
  if (!res.ok) throw new Error(`Starting a guest failed: ${String(res.status)}`);
  const { accessToken: token } = (await res.json()) as { accessToken: string };
  const diaries = await fetch(`${API_URL}/v1/diaries`, {
    headers: { ...headers, authorization: `Bearer ${token}` },
  });
  const [diary] = ((await diaries.json()) as { items: { id: string }[] }).items;
  if (!diary) throw new Error('The guest has no diary');
  return { token, diaryId: diary.id };
}
