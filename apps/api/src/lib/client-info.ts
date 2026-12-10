import type { FastifyRequest } from 'fastify';

export type ClientPlatform = 'web' | 'android' | 'ios' | 'unknown';

export interface ClientInfo {
  platform: ClientPlatform;
  version: string | null;
}

const CLIENT_HEADER = /^(web|android|ios)\/(\d+\.\d+\.\d+)$/;

/** Parses `X-Client: web/1.4.0` (docs/SPEC.md Section 12 conventions). */
export function clientInfo(request: FastifyRequest): ClientInfo {
  const header = request.headers['x-client'];
  const match = typeof header === 'string' ? CLIENT_HEADER.exec(header) : null;
  if (!match?.[1] || !match[2]) return { platform: 'unknown', version: null };
  return { platform: match[1] as ClientPlatform, version: match[2] };
}
