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

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: newPasswordSchema,
  displayName: z.string().trim().min(1).max(80),
  timezone: timezoneSchema,
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  device: deviceInputSchema,
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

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
export const forgotPasswordRequestSchema = z.object({ email: emailSchema });
export const resetPasswordRequestSchema = z.object({
  token: tokenSchema,
  newPassword: newPasswordSchema,
});
