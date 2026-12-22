import { randomUUID } from 'node:crypto';
import { generateKey, Keyring } from '@lifebook/crypto';
import { createDatabase, type DatabaseConnection } from '@lifebook/db';
import { setUpBucket } from '@lifebook/storage';
import { cloneTestDatabase, type TestDatabaseUrls } from '@lifebook/db/testing';
import type { FastifyInstance } from 'fastify';
import { inject } from 'vitest';
import { buildApp } from '../src/app';
import type { ReadinessCheck } from '../src/modules/health/readiness';
import { DEFAULT_RATE_LIMITS, type RateLimits } from '../src/plugins/rate-limit';
import { createServices, type AppServices, type CreateServicesOptions } from '../src/services';
import { testConfig } from './config';
import { MemoryMailer } from './memory-mailer';

/** A fresh, migrated database for the calling test file. */
export function isolatedDatabase(): Promise<TestDatabaseUrls> {
  return cloneTestDatabase({ ownerUrl: inject('ownerUrl'), appUrl: inject('appUrl') });
}

/** Generous limits so tests are not throttled unless a test opts in. */
const RELAXED_LIMITS: RateLimits = Object.fromEntries(
  Object.keys(DEFAULT_RATE_LIMITS).map((k) => [k, { max: 10_000, windowMs: 60_000 }]),
) as unknown as RateLimits;

export interface TestApp {
  app: FastifyInstance;
  mailer: MemoryMailer;
  services: AppServices;
  /** Owner connection for assertions/fixtures that bypass RLS. */
  owner: DatabaseConnection;
  close: () => Promise<void>;
}

export interface TestAppOptions {
  /** Omit to use unreachable datastores (for tests that never touch them). */
  database?: TestDatabaseUrls;
  rateLimits?: Partial<RateLimits>;
  readinessChecks?: ReadinessCheck[];
  config?: Record<string, string>;
  /** Stand-ins for Google and Cloudflare. */
  signIn?: Pick<CreateServicesOptions, 'google' | 'botCheck'>;
  /** Use the test S3 server with a fresh bucket of this name (3–63 lowercase characters). */
  storageBucket?: string;
}

export async function createTestApp(options: TestAppOptions = {}): Promise<TestApp> {
  const config = testConfig({
    ...(options.database && {
      DATABASE_URL: options.database.appUrl,
      REDIS_URL: inject('redisUrl'),
    }),
    ...(options.storageBucket && { ...inject('storageEnv'), S3_BUCKET: options.storageBucket }),
    ...options.config,
  });
  const mailer = new MemoryMailer();
  const keyring = new Keyring(new Map([[1, generateKey()]]), 1);
  const services = createServices(config, { keyring, mailer, ...options.signIn });
  const owner = createDatabase({
    url: options.database?.ownerUrl ?? config.DATABASE_URL,
    maxConnections: 2,
  });

  if (options.storageBucket) {
    await setUpBucket(services.objectStore, { allowedOrigins: [config.APP_URL] });
  }

  const app = await buildApp({
    config,
    services,
    rateLimits: { ...RELAXED_LIMITS, ...options.rateLimits },
    rateLimitNamespace: `test-${randomUUID()}:`,
    ...(options.readinessChecks && { readinessChecks: options.readinessChecks }),
  });

  return {
    app,
    mailer,
    services,
    owner,
    close: async () => {
      await app.close();
      await services.close();
      await owner.close();
    },
  };
}
