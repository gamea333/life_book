import type { TestProject } from 'vitest/node';
import { startTestDatabase } from '../src/testing';

declare module 'vitest' {
  export interface ProvidedContext {
    ownerUrl: string;
    appUrl: string;
  }
}

/** One Postgres container per test run, shared by all integration test files. */
export default async function setup(project: TestProject) {
  const database = await startTestDatabase();
  project.provide('ownerUrl', database.ownerUrl);
  project.provide('appUrl', database.appUrl);
  return database.stop;
}
