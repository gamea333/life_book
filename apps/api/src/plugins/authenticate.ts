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
  /** When the presented access token expires. */
  tokenExpiresAt: Date;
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

/**
 * The user and device behind a token, if the user is active and the device not revoked. Checked
 * on every request, so revoking a device takes effect immediately, not when its token expires.
 */
export async function activeSession(
  db: Database,
  userId: string,
  deviceId: string,
): Promise<{ emailVerified: boolean } | null> {
  const [row] = await withUser(db, userId, (tx) =>
    tx
      .select({
        status: users.status,
        emailVerifiedAt: users.emailVerifiedAt,
        demoExpiresAt: users.demoExpiresAt,
        revokedAt: devices.revokedAt,
      })
      .from(users)
      .innerJoin(devices, and(eq(devices.userId, users.id), eq(devices.id, deviceId)))
      .where(eq(users.id, userId)),
  );
  if (!row || row.status !== 'active' || row.revokedAt) return null;
  if (row.demoExpiresAt && row.demoExpiresAt <= new Date()) return null;
  return { emailVerified: row.emailVerifiedAt !== null };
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
      const token = await accessTokens.verify(header.slice('Bearer '.length));
      const session = await activeSession(db, token.userId, token.deviceId);
      if (!session) throw new AppError('AUTH_REQUIRED');
      request.auth = {
        userId: token.userId,
        deviceId: token.deviceId,
        emailVerified: session.emailVerified,
        tokenExpiresAt: token.expiresAt,
      };
    });

    app.decorate('requireVerifiedEmail', async (request: FastifyRequest) => {
      if (!authOf(request).emailVerified) throw new AppError('EMAIL_NOT_VERIFIED');
    });
  },
);
