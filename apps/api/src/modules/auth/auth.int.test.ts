import { schema } from '@lifebook/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import {
  bearer,
  login,
  refresh,
  register,
  signedInUser,
  uniqueEmail,
  WEB,
  type LoginResponse,
  type TokenResponse,
} from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';
import { TEST_JWT_PRIVATE_KEY_PEM } from '../../../test/config';
import { AccessTokens } from './access-tokens';

const database = await isolatedDatabase();
const { app, mailer, owner, close } = await createTestApp({ database });

// A guarded route standing in for upload init (phase 1.5), which requires a verified email.
app.get(
  '/test/verified-only',
  { preHandler: [app.authenticate, app.requireVerifiedEmail] },
  () => ({ ok: true }),
);

afterAll(close);

const code = (res: { json: () => unknown }) => (res.json() as { code?: string }).code;

describe('register → verify → login → refresh → reuse detection', () => {
  it('runs the full session lifecycle', async () => {
    const email = uniqueEmail();

    const registered = await register(app, email);
    expect(registered.statusCode).toBe(202);
    await app.authService.drainEmails();
    const verifyToken = mailer.tokenFor(email, /Verify/);

    // Unverified users can sign in but cannot use media features.
    const unverified = (await login(app, email)).json<LoginResponse>();
    expect(unverified.user.emailVerified).toBe(false);
    const blocked = await app.inject({
      method: 'GET',
      url: '/test/verified-only',
      headers: bearer(unverified.accessToken),
    });
    expect(blocked.statusCode).toBe(403);
    expect(code(blocked)).toBe('EMAIL_NOT_VERIFIED');

    const verified = await app.inject({
      method: 'POST',
      url: '/v1/auth/verify-email',
      payload: { token: verifyToken },
    });
    expect(verified.statusCode).toBe(204);
    const reused = await app.inject({
      method: 'POST',
      url: '/v1/auth/verify-email',
      payload: { token: verifyToken },
    });
    expect(code(reused)).toBe('AUTH_TOKEN_INVALID');

    const loggedIn = await login(app, email);
    expect(loggedIn.statusCode).toBe(200);
    const session = loggedIn.json<LoginResponse>();
    expect(session.refreshToken).toBeTypeOf('string');

    const me = await app.inject({
      method: 'GET',
      url: '/v1/me',
      headers: bearer(session.accessToken),
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ email, emailVerified: true, timezone: 'Asia/Kolkata' });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/test/verified-only',
          headers: bearer(session.accessToken),
        })
      ).statusCode,
    ).toBe(200);

    const rotated = await refresh(app, session.refreshToken ?? '');
    expect(rotated.statusCode).toBe(200);
    const next = rotated.json<TokenResponse>();
    expect(next.refreshToken).not.toBe(session.refreshToken);

    // Move the old token's use outside the grace window, then replay it: theft.
    await owner.db.execute(
      sql`UPDATE refresh_tokens SET used_at = now() - interval '1 minute' WHERE used_at IS NOT NULL`,
    );
    const replay = await refresh(app, session.refreshToken ?? '');
    expect(replay.statusCode).toBe(401);
    expect(code(replay)).toBe('AUTH_REFRESH_REUSED');

    // The whole family is revoked, including the newest token.
    const afterTheft = await refresh(app, next.refreshToken ?? '');
    expect(afterTheft.statusCode).toBe(401);
    expect(code(afterTheft)).toBe('AUTH_REQUIRED');
  });

  it('honours the just-rotated token within the grace window (two tabs refreshing)', async () => {
    const { session } = await signedInUser(app, mailer);
    const [a, b] = await Promise.all([
      refresh(app, session.refreshToken ?? ''),
      refresh(app, session.refreshToken ?? ''),
    ]);
    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
  });

  it('rejects unknown and garbage refresh tokens', async () => {
    expect((await refresh(app, 'x'.repeat(43))).statusCode).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/v1/auth/refresh' })).statusCode).toBe(401);
  });
});

describe('registration', () => {
  it('does not reveal an existing email; the owner is told instead', async () => {
    const { email } = await signedInUser(app, mailer);
    const again = await register(app, email);
    expect(again.statusCode).toBe(202);
    await app.authService.drainEmails();
    expect(mailer.to(email).at(-1)?.subject).toMatch(/tried to create/);
    expect(await owner.db.$count(schema.users, eq(schema.users.email, email))).toBe(1);
  });

  it('creates the encryption key with the account', async () => {
    const { session } = await signedInUser(app, mailer);
    expect(
      await owner.db.$count(schema.userKeys, eq(schema.userKeys.userId, session.user.id)),
    ).toBe(1);
  });

  it.each([
    ['too short', 'short1234'],
    ['common', 'password1234'],
  ])('rejects a %s password with a field error', async (_name, password) => {
    const res = await register(app, uniqueEmail(), password);
    expect(res.statusCode).toBe(422);
    expect(res.json<{ errors: { path: string }[] }>().errors[0]?.path).toBe('body.password');
  });

  it('rejects a password containing the email name', async () => {
    const res = await register(app, 'aditya.mehra@example.dev', 'aditya.mehra-2026!');
    expect(res.statusCode).toBe(422);
  });

  it('is refused where new accounts are switched off, while sign-in still works', async () => {
    const closed = await createTestApp({ database, config: { SIGN_UP: 'false' } });
    try {
      expect((await register(closed.app, uniqueEmail())).statusCode).toBe(404);
      const { email } = await signedInUser(app, mailer);
      expect((await login(closed.app, email)).statusCode).toBe(200);
    } finally {
      await closed.close();
    }
  });
});

describe('login', () => {
  it('gives identical answers for a wrong password and an unknown email, in similar time', async () => {
    const { email } = await signedInUser(app, mailer);
    const wrong = () => login(app, email, { password: 'not-the-password-123' });
    const unknown = () => login(app, uniqueEmail(), { password: 'not-the-password-123' });

    const [w, u] = [await wrong(), await unknown()];
    expect([w.statusCode, u.statusCode]).toEqual([401, 401]);
    const strip = (body: unknown) => ({ ...(body as object), requestId: undefined });
    expect(strip(w.json())).toEqual(strip(u.json()));

    // Interleaved, so a slow moment on a shared CI runner hits both paths alike.
    const times = { wrong: [] as number[], unknown: [] as number[] };
    const time = async (fn: () => Promise<unknown>, into: number[]) => {
      const start = performance.now();
      await fn();
      into.push(performance.now() - start);
    };
    for (let i = 0; i < 9; i++) {
      await time(wrong, times.wrong);
      await time(unknown, times.unknown);
    }
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[4] ?? 0;
    const ratio = median(times.wrong) / median(times.unknown);
    // Both paths run one full Argon2id verification; DB work differs by microseconds. Skipping
    // the hash for unknown emails would show up as a ratio far above these bounds.
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });

  it('rate limits per IP and email with Retry-After', async () => {
    const limited = await createTestApp({
      database: await isolatedDatabase(),
      rateLimits: { login: { max: 2, windowMs: 60_000 } },
    });
    try {
      const email = uniqueEmail();
      const attempts = [];
      for (let i = 0; i < 3; i++)
        attempts.push(await login(limited.app, email, { password: 'wrong-password-123' }));
      expect(attempts.map((r) => r.statusCode)).toEqual([401, 401, 429]);
      expect(attempts[2]?.headers['retry-after']).toBeDefined();
      expect(code(attempts[2] ?? { json: () => ({}) })).toBe('RATE_LIMITED');
      // A different email from the same IP is not blocked.
      expect(
        (await login(limited.app, uniqueEmail(), { password: 'wrong-password-123' })).statusCode,
      ).toBe(401);
    } finally {
      await limited.close();
    }
  });
});

describe('access tokens', () => {
  it('distinguishes expired from invalid tokens', async () => {
    const { session } = await signedInUser(app, mailer);
    const expired = await new AccessTokens(TEST_JWT_PRIVATE_KEY_PEM, -60).sign({
      userId: session.user.id,
      deviceId: 'irrelevant',
    });
    const tampered = `${session.accessToken.slice(0, -4)}AAAA`;

    const e = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(expired.token) });
    const t = await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(tampered) });
    const none = await app.inject({ method: 'GET', url: '/v1/me' });
    expect([code(e), code(t), code(none)]).toEqual([
      'AUTH_TOKEN_EXPIRED',
      'AUTH_REQUIRED',
      'AUTH_REQUIRED',
    ]);
  });
});

describe('web cookie transport', () => {
  it('keeps the refresh token in an httpOnly cookie and only honours it from web clients', async () => {
    const { email } = await signedInUser(app, mailer);
    const res = await login(app, email, { headers: WEB });
    expect(res.json<LoginResponse>().refreshToken).toBeUndefined();

    const cookie = res.cookies.find((c) => c.name === 'lb_refresh');
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/v1/auth' });
    const cookies = { lb_refresh: cookie?.value ?? '' };

    const fromWeb = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      headers: WEB,
      cookies,
    });
    expect(fromWeb.statusCode).toBe(200);
    expect(fromWeb.cookies.find((c) => c.name === 'lb_refresh')?.value).not.toBe(cookie?.value);

    const nextCookie = {
      lb_refresh: fromWeb.cookies.find((c) => c.name === 'lb_refresh')?.value ?? '',
    };
    const withoutHeader = await app.inject({
      method: 'POST',
      url: '/v1/auth/refresh',
      cookies: nextCookie,
    });
    expect(withoutHeader.statusCode).toBe(401);
  });
});

describe('password reset', () => {
  it('always answers 202 and sends nothing for unknown emails', async () => {
    const email = uniqueEmail();
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/forgot-password',
      payload: { email },
    });
    expect(res.statusCode).toBe(202);
    await app.authService.drainEmails();
    expect(mailer.to(email)).toHaveLength(0);
  });

  it('resets the password, signs out every device, and is single use', async () => {
    const { email, session } = await signedInUser(app, mailer);
    const second = (await login(app, email, { device: 'Second phone' })).json<LoginResponse>();

    await app.inject({ method: 'POST', url: '/v1/auth/forgot-password', payload: { email } });
    await app.authService.drainEmails();
    const token = mailer.tokenFor(email, /Reset/);

    const newPassword = 'amber-meadow-compass-77';
    const reset = await app.inject({
      method: 'POST',
      url: '/v1/auth/reset-password',
      payload: { token, newPassword },
    });
    expect(reset.statusCode).toBe(204);

    for (const s of [session, second]) {
      expect((await refresh(app, s.refreshToken ?? '')).statusCode).toBe(401);
      expect(
        (await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(s.accessToken) }))
          .statusCode,
      ).toBe(401);
    }
    expect((await login(app, email)).statusCode).toBe(401);
    expect((await login(app, email, { password: newPassword })).statusCode).toBe(200);

    const replay = await app.inject({
      method: 'POST',
      url: '/v1/auth/reset-password',
      payload: { token, newPassword: 'another-river-stone-88' },
    });
    expect(code(replay)).toBe('AUTH_TOKEN_INVALID');
  });
});

describe('logout', () => {
  it('revokes the device so its refresh and access tokens stop working', async () => {
    const { session } = await signedInUser(app, mailer);
    const out = await app.inject({
      method: 'POST',
      url: '/v1/auth/logout',
      headers: bearer(session.accessToken),
    });
    expect(out.statusCode).toBe(204);
    expect((await refresh(app, session.refreshToken ?? '')).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url: '/v1/me', headers: bearer(session.accessToken) }))
        .statusCode,
    ).toBe(401);
  });

  it('records security events in the audit log', async () => {
    const { session } = await signedInUser(app, mailer);
    const rows = await owner.db
      .select({ action: schema.auditLog.action })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.userId, session.user.id));
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['register', 'email_verified', 'login']),
    );
  });
});
