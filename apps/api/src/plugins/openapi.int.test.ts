import { afterAll, expect, it } from 'vitest';
import { createTestApp } from '../../test/test-app';

const { app, close } = await createTestApp({ readinessChecks: [] });
afterAll(close);

/**
 * `/v1` is frozen: phone apps in people's hands depend on it. Adding to it is fine, breaking it
 * needs `/v2`. Any change shows up in openapi.json, so it is reviewed with the code:
 *   pnpm --filter @lifebook/api test openapi -u
 */
it('matches the published API description', async () => {
  await app.ready();
  const document = JSON.stringify(app.swagger(), null, 2);
  await expect(`${document}\n`).toMatchFileSnapshot('../../openapi.json');
});
