import { randomUUID } from 'node:crypto';
import type { DeviceResponse } from '@lifebook/shared';
import { afterAll, describe, expect, it } from 'vitest';
import {
  bearer,
  login,
  refresh,
  signedInUser,
  type LoginResponse,
} from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { app, mailer, close } = await createTestApp({ database: await isolatedDatabase() });
afterAll(close);

describe('devices', () => {
  it('lists signed-in devices and revokes another one immediately', async () => {
    const { email, session: laptop } = await signedInUser(app, mailer);
    const phone = (await login(app, email, { device: 'Pixel 8 app' })).json<LoginResponse>();

    const list = await app.inject({
      method: 'GET',
      url: '/v1/devices',
      headers: bearer(laptop.accessToken),
    });
    const items = list.json<{ items: DeviceResponse[] }>().items;
    expect(items).toHaveLength(2);
    expect(items.filter((d) => d.current)).toHaveLength(1);
    const phoneDevice = items.find((d) => d.name === 'Pixel 8 app');

    const revoke = await app.inject({
      method: 'DELETE',
      url: `/v1/devices/${phoneDevice?.id ?? ''}`,
      headers: bearer(laptop.accessToken),
    });
    expect(revoke.statusCode).toBe(204);

    // Revoked device: cannot refresh, and its unexpired access token stops working at once.
    expect((await refresh(app, phone.refreshToken ?? '')).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(phone.accessToken) }))
        .statusCode,
    ).toBe(401);
    // The laptop is unaffected.
    expect(
      (await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(laptop.accessToken) }))
        .statusCode,
    ).toBe(200);
  });

  it("returns 404 for unknown devices and for another user's device", async () => {
    const a = await signedInUser(app, mailer);
    const b = await signedInUser(app, mailer);
    const bDevices = (
      await app.inject({
        method: 'GET',
        url: '/v1/devices',
        headers: bearer(b.session.accessToken),
      })
    ).json<{
      items: DeviceResponse[];
    }>();

    const unknown = await app.inject({
      method: 'DELETE',
      url: `/v1/devices/${randomUUID()}`,
      headers: bearer(a.session.accessToken),
    });
    const foreign = await app.inject({
      method: 'DELETE',
      url: `/v1/devices/${bDevices.items[0]?.id ?? ''}`,
      headers: bearer(a.session.accessToken),
    });
    expect([unknown.statusCode, foreign.statusCode]).toEqual([404, 404]);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(b.session.accessToken) }))
        .statusCode,
    ).toBe(200);
  });
});
