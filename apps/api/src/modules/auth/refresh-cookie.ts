import type { CookieSerializeOptions } from '@fastify/cookie';

export const REFRESH_COOKIE = 'lb_refresh';

/** httpOnly + SameSite=Lax + scoped to the auth routes (docs/SPEC.md AUTH-3). */
export function refreshCookieOptions(
  secure: boolean,
  maxAgeSeconds: number,
): CookieSerializeOptions {
  return { httpOnly: true, secure, sameSite: 'lax', path: '/v1/auth', maxAge: maxAgeSeconds };
}
