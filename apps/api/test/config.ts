import { generateKeyPairSync } from 'node:crypto';
import { loadApiConfig, type ApiConfig } from '../src/config';

const jwtKeyPem = generateKeyPairSync('ed25519').privateKey.export({
  type: 'pkcs8',
  format: 'pem',
});

export const TEST_JWT_PRIVATE_KEY_PEM = jwtKeyPem;

/** Valid config for tests. URLs default to unreachable ports; integration tests pass real ones. */
export function testConfig(overrides: Record<string, string> = {}): ApiConfig {
  return loadApiConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    APP_URL: 'http://localhost:3000',
    DATABASE_URL: 'postgres://lifebook_app:x@127.0.0.1:1/lifebook',
    REDIS_URL: 'redis://127.0.0.1:1',
    JWT_PRIVATE_KEY: Buffer.from(jwtKeyPem).toString('base64'),
    SMTP_URL: 'smtp://127.0.0.1:1',
    EMAIL_FROM: 'Lifebook <test@lifebook.local>',
    S3_ENDPOINT: 'http://127.0.0.1:1',
    S3_BUCKET: 'lifebook-test',
    S3_ACCESS_KEY_ID: 'test',
    S3_SECRET_ACCESS_KEY: 'test',
    ...overrides,
  });
}
