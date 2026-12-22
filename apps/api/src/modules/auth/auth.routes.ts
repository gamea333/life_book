import {
  acceptedResponseSchema,
  forgotPasswordRequestSchema,
  googleSignInRequestSchema,
  guestRequestSchema,
  loginRequestSchema,
  loginResponseSchema,
  refreshRequestSchema,
  registerRequestSchema,
  resetPasswordRequestSchema,
  tokenResponseSchema,
  verifyEmailRequestSchema,
  type TokenResponse,
} from '@lifebook/shared';
import { AppError } from '@lifebook/shared';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { clientInfo } from '../../lib/client-info';
import { requestMeta } from '../../lib/request-meta';
import { authOf } from '../../plugins/authenticate';
import { routeRateLimit, type RateLimits } from '../../plugins/rate-limit';
import type { AuthService, IssuedSession } from './auth.service';
import type { BotCheck } from './bot-check';
import { REFRESH_COOKIE, refreshCookieOptions } from './refresh-cookie';

export interface AuthRoutesOptions {
  auth: AuthService;
  botCheck: BotCheck | null;
  rateLimits: RateLimits;
  cookieSecure: boolean;
}

const noContent = { 204: z.null().describe('No content') };

const limit = routeRateLimit;

const emailKey = (request: FastifyRequest) => {
  const email = (request.body as { email?: unknown } | null)?.email;
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
};

export const authRoutes: FastifyPluginAsyncZod<AuthRoutesOptions> = async (
  app,
  { auth, botCheck, rateLimits, cookieSecure },
) => {
  const isWeb = (request: FastifyRequest) => clientInfo(request).platform === 'web';

  /** AUTH-8: refuses scripts on the forms anyone can send, where the check is switched on. */
  const refuseBots = async (request: FastifyRequest, token: string | undefined) => {
    if (botCheck && !(await botCheck(token, request.clientIp)))
      throw new AppError('BOT_CHECK_FAILED');
  };

  /** Web: refresh token goes into an httpOnly cookie only. Mobile: returned in the body. */
  const sendSession = (
    request: FastifyRequest,
    reply: FastifyReply,
    session: IssuedSession,
  ): TokenResponse => {
    const body: TokenResponse = {
      accessToken: session.access.token,
      accessTokenExpiresAt: session.access.expiresAt.toISOString(),
    };
    if (isWeb(request)) {
      const maxAge = Math.floor((session.refreshExpiresAt.getTime() - Date.now()) / 1000);
      void reply.setCookie(
        REFRESH_COOKIE,
        session.refreshToken,
        refreshCookieOptions(cookieSecure, maxAge),
      );
    } else {
      body.refreshToken = session.refreshToken;
    }
    return body;
  };

  app.post(
    '/register',
    {
      schema: {
        tags: ['auth'],
        summary: 'Create an account and send a verification email',
        description:
          'Responds identically whether or not the email is already registered. ' +
          '404 where new accounts are switched off.',
        body: registerRequestSchema,
        response: { 202: acceptedResponseSchema },
      },
      config: limit(rateLimits.register, (request) => request.clientIp),
    },
    async (request, reply) => {
      await refuseBots(request, request.body.turnstileToken);
      await auth.register(request.body, requestMeta(request));
      return reply.status(202).send({ status: 'accepted' });
    },
  );

  app.post(
    '/verify-email',
    {
      schema: {
        tags: ['auth'],
        summary: 'Confirm an email address',
        body: verifyEmailRequestSchema,
        response: noContent,
      },
    },
    async (request, reply) => {
      await auth.verifyEmail(request.body.token, requestMeta(request));
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/resend-verification',
    {
      schema: {
        tags: ['auth'],
        summary: 'Send a new verification email',
        security: [{ bearerAuth: [] }],
        response: { 202: acceptedResponseSchema },
      },
      preHandler: app.authenticate,
      config: limit(rateLimits.emailSend, (request) => `user:${authOf(request).userId}`),
    },
    async (request, reply) => {
      await auth.resendVerification(authOf(request).userId);
      return reply.status(202).send({ status: 'accepted' });
    },
  );

  app.post(
    '/login',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign in with email and password',
        body: loginRequestSchema,
        response: { 200: loginResponseSchema },
      },
      config: limit(rateLimits.login, (request) => `${request.clientIp}|${emailKey(request)}`),
    },
    async (request, reply) => {
      await refuseBots(request, request.body.turnstileToken);
      const session = await auth.login(request.body, requestMeta(request));
      return { ...sendSession(request, reply, session), user: session.user };
    },
  );

  app.post(
    '/google',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign in with Google',
        description:
          'Send the code from Google’s sign-in page (authorization code flow with PKCE, returning ' +
          'to `/auth/google` on the website). Creates an account the first time, or links the ' +
          'account with the same verified email. 403 `EMAIL_NOT_VERIFIED` when that account has ' +
          'not verified its email; 404 where Google sign-in is not set up.',
        body: googleSignInRequestSchema,
        response: { 200: loginResponseSchema },
      },
      config: limit(rateLimits.google, (request) => request.clientIp),
    },
    async (request, reply) => {
      const session = await auth.signInWithGoogle(request.body, requestMeta(request));
      return { ...sendSession(request, reply, session), user: session.user };
    },
  );

  app.post(
    '/guest',
    {
      schema: {
        tags: ['auth'],
        summary: 'Start a guest demo: a private, empty account deleted after 24 hours',
        description:
          'Needs no email or password. 404 where the demo is switched off; 503 `DEMO_FULL` ' +
          'while too many guests are stored. `user.demoExpiresAt` says when it ends.',
        body: guestRequestSchema,
        response: { 200: loginResponseSchema },
      },
      config: limit(rateLimits.guest, (request) => request.clientIp),
    },
    async (request, reply) => {
      await refuseBots(request, request.body.turnstileToken);
      const session = await auth.startGuest(request.body, requestMeta(request));
      return { ...sendSession(request, reply, session), user: session.user };
    },
  );

  app.post(
    '/refresh',
    {
      schema: {
        tags: ['auth'],
        summary: 'Rotate the refresh token and get a new access token',
        description:
          'Web clients send the httpOnly cookie (with `X-Client: web/x.y.z`); mobile clients send the token in the body.',
        body: refreshRequestSchema,
        response: { 200: tokenResponseSchema },
      },
      config: limit(rateLimits.refresh, (request) => request.clientIp),
    },
    async (request, reply) => {
      // The cookie is honoured only for web clients: the custom header forces a CORS preflight (CSRF defence).
      const token =
        request.body?.refreshToken ??
        (isWeb(request) ? request.cookies[REFRESH_COOKIE] : undefined);
      if (!token) throw new AppError('AUTH_REQUIRED');
      try {
        return sendSession(request, reply, await auth.refresh(token, requestMeta(request)));
      } catch (error) {
        if (isWeb(request)) void reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
        throw error;
      }
    },
  );

  app.post(
    '/logout',
    {
      schema: {
        tags: ['auth'],
        summary: 'Sign out this device',
        security: [{ bearerAuth: [] }],
        response: noContent,
      },
      preHandler: app.authenticate,
    },
    async (request, reply) => {
      const { userId, deviceId } = authOf(request);
      await auth.revokeDevice(userId, deviceId, requestMeta(request), 'logout');
      void reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/forgot-password',
    {
      schema: {
        tags: ['auth'],
        summary: 'Email a password reset link',
        description: 'Always 202, whether or not the account exists.',
        body: forgotPasswordRequestSchema,
        response: { 202: acceptedResponseSchema },
      },
      config: limit(rateLimits.emailSend, emailKey),
    },
    async (request, reply) => {
      await refuseBots(request, request.body.turnstileToken);
      await auth.forgotPassword(request.body.email, requestMeta(request));
      return reply.status(202).send({ status: 'accepted' });
    },
  );

  app.post(
    '/reset-password',
    {
      schema: {
        tags: ['auth'],
        summary: 'Set a new password using a reset link',
        body: resetPasswordRequestSchema,
        response: noContent,
      },
    },
    async (request, reply) => {
      await auth.resetPassword(request.body.token, request.body.newPassword, requestMeta(request));
      return reply.status(204).send(null);
    },
  );
};
