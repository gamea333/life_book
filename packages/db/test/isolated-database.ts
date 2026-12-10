import { inject } from 'vitest';
import { cloneTestDatabase, type TestDatabaseUrls } from '../src/testing';

/** A fresh, migrated database for the calling test file. */
export function isolatedDatabase(): Promise<TestDatabaseUrls> {
  return cloneTestDatabase({ ownerUrl: inject('ownerUrl'), appUrl: inject('appUrl') });
}
