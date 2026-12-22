import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';

/** Sent by the website's sign-in proxy (apps/web/src/app/v1/auth), never by browsers. */
const SECRET_HEADER = 'x-web-proxy-secret';
const VISITOR_IP_HEADER = 'x-visitor-ip';

declare module 'fastify' {
  interface FastifyRequest {
    /** The visitor's address. Use it instead of `ip`, which may be the website's server. */
    clientIp: string;
  }
}

export interface ClientIpOptions {
  /** Shared with the website; without it the visitor header is ignored. */
  webProxySecret: string | undefined;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Sign-in requests reach the API through the website's server (ADR 0022), so per-IP limits would
 * count all visitors as one. The website names the visitor and proves itself with a secret.
 */
export const clientIpPlugin = fp((app: FastifyInstance, { webProxySecret }: ClientIpOptions) => {
  const expected = webProxySecret === undefined ? null : digest(webProxySecret);

  const resolve = (request: FastifyRequest): string => {
    const secret = request.headers[SECRET_HEADER];
    const visitor = request.headers[VISITOR_IP_HEADER];
    if (!expected || typeof secret !== 'string' || typeof visitor !== 'string') return request.ip;
    return timingSafeEqual(digest(secret), expected) && isIP(visitor) !== 0 ? visitor : request.ip;
  };

  app.decorateRequest('clientIp', '');
  app.addHook('onRequest', async (request) => {
    request.clientIp = resolve(request);
  });
});
