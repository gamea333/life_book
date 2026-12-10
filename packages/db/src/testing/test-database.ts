import { randomUUID } from 'node:crypto';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { runMigrations } from '../migrate';

export const POSTGRES_IMAGE = 'pgvector/pgvector:pg18';
const APP_PASSWORD = 'lifebook_app_test';

export interface TestDatabaseUrls {
  /** Superuser/owner connection (migrations, fixtures that bypass RLS). */
  ownerUrl: string;
  /** Application role connection: RLS enforced. */
  appUrl: string;
}

export interface TestDatabase {
  /** Migrated template database. Never query it directly: clone it with cloneTestDatabase(). */
  ownerUrl: string;
  /** Application role connection: RLS enforced. */
  appUrl: string;
  stop: () => Promise<void>;
}

/**
 * Starts a throwaway Postgres 18 + pgvector, applies migrations, and enables the app role login.
 * Call once per test run (vitest globalSetup).
 */
export async function startTestDatabase(): Promise<TestDatabase> {
  const container = await new PostgreSqlContainer(POSTGRES_IMAGE)
    .withDatabase('lifebook')
    .withUsername('lifebook_owner')
    .withPassword('lifebook_owner')
    .start();

  const ownerUrl = container.getConnectionUri();
  await runMigrations(ownerUrl);

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  await client.query(`ALTER ROLE lifebook_app LOGIN PASSWORD '${APP_PASSWORD}'`);
  await client.end();

  const appUrl = new URL(ownerUrl);
  appUrl.username = 'lifebook_app';
  appUrl.password = APP_PASSWORD;

  return {
    ownerUrl,
    appUrl: appUrl.toString(),
    stop: async () => {
      await container.stop();
    },
  };
}

function withDatabase(url: string, database: string): string {
  const next = new URL(url);
  next.pathname = `/${database}`;
  return next.toString();
}

/**
 * Creates an isolated copy of the migrated template database (fast: Postgres copies files),
 * so test files never see each other's rows. Call once per test file.
 */
export async function cloneTestDatabase({
  ownerUrl,
  appUrl,
}: TestDatabaseUrls): Promise<TestDatabaseUrls> {
  const template = new URL(ownerUrl).pathname.slice(1);
  const name = `test_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: withDatabase(ownerUrl, 'postgres') });
  await admin.connect();
  try {
    // Concurrent clones of one template can briefly collide; retry a few times.
    for (let attempt = 1; ; attempt++) {
      try {
        await admin.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
        break;
      } catch (error) {
        if (attempt >= 10) throw error;
        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
  } finally {
    await admin.end();
  }
  return { ownerUrl: withDatabase(ownerUrl, name), appUrl: withDatabase(appUrl, name) };
}
