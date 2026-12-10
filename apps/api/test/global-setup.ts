import { startTestDatabase } from '@lifebook/db/testing';
import { GenericContainer } from 'testcontainers';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
    redisUrl: string;
  }
}

/** One Postgres (migrated template) and one Redis per test run. */
export default async function setup(project: TestProject) {
  const [database, redis] = await Promise.all([
    startTestDatabase(),
    new GenericContainer('redis:7-alpine').withExposedPorts(6379).start(),
  ]);
  project.provide('ownerUrl', database.ownerUrl);
  project.provide('appUrl', database.appUrl);
  project.provide('redisUrl', `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`);
  return async () => {
    await Promise.all([database.stop(), redis.stop()]);
  };
}
