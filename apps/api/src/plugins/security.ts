import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';

export interface SecurityOptions {
  allowedOrigins: string[];
}

/** Security headers and a strict CORS allowlist. */
export const securityPlugin = fp(
  async (app: FastifyInstance, { allowedOrigins }: SecurityOptions) => {
    await app.register(helmet, {
      // The API serves JSON only; the dev-only /docs page relaxes this in openapi.ts.
      contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    });
    await app.register(cors, {
      origin: allowedOrigins,
      credentials: true,
      methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
      exposedHeaders: ['x-request-id', 'retry-after', 'idempotent-replayed'],
    });
  },
);
