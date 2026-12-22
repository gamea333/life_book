import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { app, mailer, close } = await createTestApp({ database: await isolatedDatabase() });
afterAll(close);

describe('/v1/me', () => {
  it('updates profile fields and validates the timezone', async () => {
    const { session } = await signedInUser(app, mailer);
    const headers = bearer(session.accessToken);

    const updated = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      headers,
      payload: { displayName: 'Ashish', timezone: 'America/New_York' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ displayName: 'Ashish', timezone: 'America/New_York' });

    const invalid = await app.inject({
      method: 'PATCH',
      url: '/v1/me',
      headers,
      payload: { timezone: 'Mars/Olympus' },
    });
    expect(invalid.statusCode).toBe(422);
    const empty = await app.inject({ method: 'PATCH', url: '/v1/me', headers, payload: {} });
    expect(empty.statusCode).toBe(422);
  });

  it('never exposes the password hash', async () => {
    const { session } = await signedInUser(app, mailer);
    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(session.accessToken),
    });
    expect(me.body).not.toMatch(/argon2|passwordHash/i);
    expect(me.json()).toMatchObject({ hasPassword: true });
  });
});
