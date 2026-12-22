import { z } from 'zod';
import { timezoneSchema } from './common';
import { deviceInputSchema } from './devices';
import { meResponseSchema } from './me';

export const PASSWORD_MIN_LENGTH = 10;
/** Upper bound keeps Argon2 hashing cost bounded (DoS protection). */
export const PASSWORD_MAX_LENGTH = 128;

export const emailSchema = z.email().max(254);
export const newPasswordSchema = z.string().min(PASSWORD_MIN_LENGTH).max(PASSWORD_MAX_LENGTH);
const tokenSchema = z.string().min(16).max(256);
/** AUTH-8: from the Turnstile widget. Needed only where the bot check is switched on. */
const turnstileTokenSchema = z.string().max(2048).optional();

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  displayName: z.string().trim().min(1).max(80),
  timezone: timezoneSchema,
  turnstileToken: turnstileTokenSchema,
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  device: deviceInputSchema,
  turnstileToken: turnstileTokenSchema,
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

/** DEMO-1: a private, empty, temporary account; nothing about the visitor is asked. */
export const guestRequestSchema = z.object({
  timezone: timezoneSchema,
  /** Whether what the guest writes and records may go to the AI providers. */
  aiConsent: z.boolean(),
  device: deviceInputSchema,
  turnstileToken: turnstileTokenSchema,
});
export type GuestRequest = z.infer<typeof guestRequestSchema>;

/** AUTH-2: the code Google's sign-in page returned, and the PKCE secret made before going there. */
export const googleSignInRequestSchema = z.object({
  code: z.string().min(1).max(2048),
  codeVerifier: z.string().regex(/^[\w.~-]{43,128}$/),
  /** For a new account. */
  timezone: timezoneSchema,
  device: deviceInputSchema,
});
export type GoogleSignInRequest = z.infer<typeof googleSignInRequestSchema>;

/**
 * Web clients (`X-Client: web/...`) receive the refresh token as an httpOnly cookie and never see it;
 * mobile clients receive it in the body and keep it in secure storage.
 */
export const tokenResponseSchema = z.object({
  accessToken: z.string(),
  accessTokenExpiresAt: z.iso.datetime(),
  refreshToken: z.string().optional(),
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

export const loginResponseSchema = tokenResponseSchema.extend({ user: meResponseSchema });
export type LoginResponse = z.infer<typeof loginResponseSchema>;

/** Nullish: web clients send no body at all (the token is in the cookie). */
export const refreshRequestSchema = z.object({ refreshToken: tokenSchema.optional() }).nullish();

export const verifyEmailRequestSchema = z.object({ token: tokenSchema });
export const forgotPasswordRequestSchema = z.object({
  email: emailSchema,
  turnstileToken: turnstileTokenSchema,
});
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;
export const resetPasswordRequestSchema = z.object({
  token: tokenSchema,
  newPassword: newPasswordSchema,
});
