import { startTestDatabase } from '@lifebook/db/testing';
import { startTestStorage } from '@lifebook/storage/testing';
import { GenericContainer } from 'testcontainers';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
    redisUrl: string;
    /** S3 settings for the test storage server; each test file uses its own bucket. */
    storageEnv: Record<string, string>;
  }
}

/** One Postgres (migrated template), one Redis and one S3 server per test run. */
export default async function setup(project: TestProject) {
  const [database, redis, storage] = await Promise.all([
    startTestDatabase(),
    new GenericContainer('redis:7-alpine').withExposedPorts(6379).start(),
    startTestStorage(),
  ]);
  project.provide('ownerUrl', database.ownerUrl);
  project.provide('appUrl', database.appUrl);
  project.provide('redisUrl', `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`);
  project.provide('storageEnv', storage.env('unused'));
  return async () => {
    await Promise.all([database.stop(), redis.stop(), storage.stop()]);
  };
}
