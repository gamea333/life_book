import { schema, withUser, type Database } from '@lifebook/db';
import { AppError } from '@lifebook/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { AccessTokens } from '../modules/auth/access-tokens';

const { devices, users } = schema;

export interface AuthContext {
  userId: string;
  deviceId: string;
  emailVerified: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
  interface FastifyInstance {
    /** preHandler: requires a valid access token for an active user on a non-revoked device. */
    authenticate: (request: FastifyRequest) => Promise<void>;
    /** preHandler (after authenticate): requires a verified email (docs/SPEC.md AUTH-1). */
    requireVerifiedEmail: (request: FastifyRequest) => Promise<void>;
  }
}

/** The authenticated context; only call from routes guarded by `authenticate`. */
export function authOf(request: FastifyRequest): AuthContext {
  if (!request.auth) throw new AppError('AUTH_REQUIRED');
  return request.auth;
}

export interface AuthenticateOptions {
  db: Database;
  accessTokens: AccessTokens;
}

export const authenticatePlugin = fp(
  (app: FastifyInstance, { db, accessTokens }: AuthenticateOptions) => {
    app.decorateRequest('auth', undefined);

    app.decorate('authenticate', async (request: FastifyRequest) => {
      const header = request.headers.authorization;
      if (!header?.startsWith('Bearer ')) throw new AppError('AUTH_REQUIRED');
      const { userId, deviceId } = await accessTokens.verify(header.slice('Bearer '.length));

      // Revoking a device takes effect immediately, not when its access token expires.
      const [row] = await withUser(db, userId, (tx) =>
        tx
          .select({
            status: users.status,
            emailVerifiedAt: users.emailVerifiedAt,
            revokedAt: devices.revokedAt,
          })
          .from(users)
          .innerJoin(devices, and(eq(devices.userId, users.id), eq(devices.id, deviceId)))
          .where(eq(users.id, userId)),
      );
      if (!row || row.status !== 'active' || row.revokedAt) throw new AppError('AUTH_REQUIRED');

      request.auth = { userId, deviceId, emailVerified: row.emailVerifiedAt !== null };
    });

    app.decorate('requireVerifiedEmail', async (request: FastifyRequest) => {
      if (!authOf(request).emailVerified) throw new AppError('EMAIL_NOT_VERIFIED');
    });
  },
);
