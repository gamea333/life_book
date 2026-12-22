import { schema } from '@lifebook/db';
import { AppError } from '@lifebook/shared';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  bearer,
  login,
  register,
  signedInUser,
  uniqueEmail,
  WEB,
  type LoginResponse,
} from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';
import type { GoogleIdentity } from './google-sign-in';

const identities = new Map<string, GoogleIdentity>();
const database = await isolatedDatabase();
const { app, owner, close } = await createTestApp({
  database,
  // Google has checked the address, so this works where email sign-up is off.
  config: { SIGN_UP: 'false' },
  signIn: {
    google: {
      identify: ({ code }) => {
        const identity = identities.get(code);
        return identity
          ? Promise.resolve(identity)
          : Promise.reject(new AppError('AUTH_TOKEN_INVALID'));
      },
    },
  },
});
const withPasswords = await createTestApp({ database });
afterAll(() => Promise.all([close(), withPasswords.close()]));

function person(email: string, changes: Partial<GoogleIdentity> = {}): string {
  const code = `code-${email}-${String(identities.size)}`;
  identities.set(code, {
    subject: `google-${email}`,
    email,
    emailVerified: true,
    name: 'Asha',
    ...changes,
  });
  return code;
}

const google = (code: string, headers: Record<string, string> = {}) =>
  app.inject({
    method: 'POST',
    url: '/v1/auth/google',
    headers,
    payload: {
      code,
      codeVerifier: 'v'.repeat(43),
      timezone: 'Asia/Kolkata',
      device: { name: 'Browser', platform: 'web' },
    },
  });
const code = (res: { json: () => unknown }) => (res.json() as { code?: string }).code;
const remove = (token: string) =>
  app.inject({
    method: 'POST',
    url: '/v1/account/delete',
    headers: bearer(token),
    payload: {},
  });

describe('sign-in with Google', () => {
  it('creates an account once, then finds it even after the address changed', async () => {
    const email = uniqueEmail();
    const first = await google(person(email), WEB);
    expect(first.statusCode).toBe(200);
    expect(first.headers['set-cookie']).toContain('HttpOnly');
    const { user } = first.json<LoginResponse>();
    expect(user).toMatchObject({
      email,
      displayName: 'Asha',
      emailVerified: true,
      hasPassword: false,
      aiConsent: false,
    });

    const moved = person(uniqueEmail(), { subject: `google-${email}` });
    expect((await google(moved)).json<LoginResponse>().user.id).toBe(user.id);
  });

  it('makes one account when two first sign-ins race', async () => {
    const email = uniqueEmail();
    const answers = await Promise.all([google(person(email)), google(person(email))]);
    expect(answers.map((res) => res.statusCode)).toEqual([200, 200]);
    const ids = answers.map((res) => res.json<LoginResponse>().user.id);
    expect(new Set(ids).size).toBe(1);
  });

  it('joins an account with the same verified email, whose password keeps working', async () => {
    const { email, session } = await signedInUser(withPasswords.app, withPasswords.mailer);
    const joined = (await google(person(email))).json<LoginResponse>();
    expect(joined.user.id).toBe(session.user.id);
    expect(joined.user.hasPassword).toBe(true);
    expect((await login(app, email)).statusCode).toBe(200);
  });

  it('never joins an account whose email nobody has confirmed (scenario A7)', async () => {
    const email = uniqueEmail();
    await register(withPasswords.app, email);
    const refused = await google(person(email));
    expect(refused.statusCode).toBe(403);
    expect(code(refused)).toBe('EMAIL_NOT_VERIFIED');
  });

  it('refuses made-up codes and addresses Google has not confirmed', async () => {
    expect(code(await google('made-up'))).toBe('AUTH_TOKEN_INVALID');
    const unconfirmed = person(uniqueEmail(), { emailVerified: false });
    expect(code(await google(unconfirmed))).toBe('EMAIL_NOT_VERIFIED');
    // Not set up there.
    const elsewhere = await withPasswords.app.inject({
      method: 'POST',
      url: '/v1/auth/google',
      payload: {
        code: 'any',
        codeVerifier: 'v'.repeat(43),
        timezone: 'Asia/Kolkata',
        device: { name: 'Browser', platform: 'web' },
      },
    });
    expect(elsewhere.statusCode).toBe(404);
  });

  it('deletes an account without a password only right after signing in', async () => {
    const signedIn = (await google(person(uniqueEmail()))).json<LoginResponse>();
    const { devices } = schema;
    await owner.db
      .update(devices)
      .set({ createdAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(devices.userId, signedIn.user.id));
    const stale = await remove(signedIn.accessToken);
    expect(stale.statusCode).toBe(403);
    expect(code(stale)).toBe('RECENT_SIGN_IN_REQUIRED');

    const again = (await google(person(signedIn.user.email))).json<LoginResponse>();
    expect(again.user.id).toBe(signedIn.user.id);
    expect((await remove(again.accessToken)).statusCode).toBe(202);
  });
});

it('asks for the bot check on every open form, where it is switched on', async () => {
  const guarded = await createTestApp({
    database,
    config: { GUEST_DEMO: 'true' },
    signIn: { botCheck: (token) => Promise.resolve(token === 'human') },
  });
  const device = { name: 'Browser', platform: 'web' };
  const email = uniqueEmail();
  const password = 'violet-harbour-lantern-42';
  const timezone = 'Asia/Kolkata';
  const forms = {
    register: { email, password, displayName: 'Asha', timezone },
    login: { email, password, device },
    'forgot-password': { email },
    guest: { timezone, aiConsent: false, device },
  };
  for (const [path, payload] of Object.entries(forms)) {
    const send = (turnstileToken?: string) =>
      guarded.app.inject({
        method: 'POST',
        url: `/v1/auth/${path}`,
        payload: { ...payload, turnstileToken },
      });
    expect(code(await send()), path).toBe('BOT_CHECK_FAILED');
    expect((await send('human')).statusCode, path).toBeLessThan(300);
  }
  await guarded.close();
});
