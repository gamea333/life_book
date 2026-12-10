import { loadApiConfig, type ApiConfig } from '../src/config';

/** Valid config for tests; no real services are contacted when readinessChecks are injected. */
export function testConfig(overrides: Record<string, string> = {}): ApiConfig {
  return loadApiConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    APP_URL: 'http://localhost:3000',
    DATABASE_URL: 'postgres://lifebook_app:lifebook_app@localhost:5432/lifebook',
    REDIS_URL: 'redis://localhost:6379',
    ...overrides,
  });
}
