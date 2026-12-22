/**
 * API for the web end-to-end tests (apps/web/e2e). The same app as production, but on its own
 * port, with rate limits relaxed and kept apart from the dev counters, so repeated runs (which
 * register many users) are not throttled. Uses the dev datastores and Mailpit. Development only.
 */
import { createHash } from 'node:crypto';
import { loadKeyringFromEnv } from '@lifebook/crypto';
import { buildApp } from '../src/app';
import type { GoogleSignIn } from '../src/modules/auth/google-sign-in';
import { loadApiConfig } from '../src/config';
import { DEFAULT_RATE_LIMITS, type RateLimits } from '../src/plugins/rate-limit';
import { createServices } from '../src/services';

const port = Number(process.env.E2E_API_PORT ?? 4100);
const webUrl = process.env.E2E_WEB_URL ?? 'http://localhost:3100';

/**
 * Stands in for Google: the test's code carries the person and the PKCE challenge the website sent,
 * which must match the verifier, as the real Google checks.
 */
const google: GoogleSignIn = {
  identify: ({ code, codeVerifier }) => {
    const { challenge, email } = JSON.parse(Buffer.from(code, 'base64url').toString()) as {
      challenge: string;
      email: string;
    };
    if (createHash('sha256').update(codeVerifier).digest('base64url') !== challenge)
      return Promise.reject(new Error('The PKCE verifier does not match'));
    return Promise.resolve({ subject: email, email, emailVerified: true, name: 'Google User' });
  },
};

async function main() {
  const config = loadApiConfig({ ...process.env, PORT: String(port), APP_URL: webUrl });
  if (config.NODE_ENV !== 'development') {
    throw new Error('The e2e API only runs with NODE_ENV=development');
  }
  const services = createServices(config, { keyring: loadKeyringFromEnv(), google });
  const rateLimits = Object.fromEntries(
    Object.keys(DEFAULT_RATE_LIMITS).map((name) => [name, { max: 10_000, windowMs: 60_000 }]),
  ) as unknown as RateLimits;
  const app = await buildApp({
    config,
    services,
    rateLimits,
    rateLimitNamespace: 'lifebook-e2e-rl:',
  });

  const shutdown = async () => {
    await app.close();
    await services.close();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown());
  process.once('SIGTERM', () => void shutdown());

  await app.listen({ port, host: '127.0.0.1' });
  console.log(`e2e api listening on ${String(port)}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
