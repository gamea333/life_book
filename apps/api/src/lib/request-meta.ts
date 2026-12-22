import type { FastifyRequest } from 'fastify';
import type { RequestMeta } from '../modules/auth/auth.service';
import { clientInfo } from './client-info';

export function requestMeta(request: FastifyRequest): RequestMeta {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.clientIp,
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 512) : null,
    appVersion: clientInfo(request).version,
  };
}
