import { randomUUID } from 'node:crypto';
import type { LoginResponse, TokenResponse } from '@lifebook/shared';
import type { FastifyInstance } from 'fastify';
import type { MemoryMailer } from './memory-mailer';

export const PASSWORD = 'violet-harbour-lantern-42';
export const WEB = { 'x-client': 'web/1.0.0' };

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export function uniqueEmail(): string {
  return `user-${randomUUID()}@example.dev`;
}

export async function register(app: FastifyInstance, email: string, password = PASSWORD) {
  return app.inject({
    method: 'POST',
    url: '/v1/auth/register',
    payload: { email, password, displayName: 'Test User', timezone: 'Asia/Kolkata' },
  });
}

export async function login(
  app: FastifyInstance,
  email: string,
  {
    password = PASSWORD,
    headers = {},
    device = 'Test device',
  }: { password?: string; headers?: Record<string, string>; device?: string } = {},
) {
  return app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    headers,
    payload: { email, password, device: { name: device, platform: 'android' } },
  });
}

export async function refresh(app: FastifyInstance, refreshToken: string) {
  return app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken } });
}

/** Registers, verifies the email, and logs in (mobile transport). */
export async function signedInUser(
  app: FastifyInstance,
  mailer: MemoryMailer,
  { verify = true } = {},
) {
  const email = uniqueEmail();
  await register(app, email);
  await app.authService.drainEmails();
  if (verify) {
    const token = mailer.tokenFor(email, /Verify/);
    await app.inject({ method: 'POST', url: '/v1/auth/verify-email', payload: { token } });
  }
  const session = (await login(app, email)).json<LoginResponse>();
  return { email, session };
}

export type { LoginResponse, TokenResponse };
