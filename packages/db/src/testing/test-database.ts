import { PostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import { runMigrations } from '../migrate';

export const POSTGRES_IMAGE = 'pgvector/pgvector:pg18';
const APP_PASSWORD = 'lifebook_app_test';

export interface TestDatabase {
  /** Superuser/owner connection (migrations, fixtures that bypass RLS). */
  ownerUrl: string;
  /** Application role connection: RLS enforced. */
  appUrl: string;
  stop: () => Promise<void>;
}

/** Starts a throwaway Postgres 18 + pgvector, applies migrations, and enables the app role login. */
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
