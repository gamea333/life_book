import { clientInfo } from './client-info';
import type { FastifyRequest } from 'fastify';

/** Oldest phone apps this API still serves. Raise it together with a change that breaks them. */
export const MINIMUM_SUPPORTED_CLIENT = { android: '0.1.0', ios: '0.1.0' } as const;

export function isOlderVersion(version: string, minimum: string): boolean {
  const [a, b] = [version, minimum].map((v) => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) {
    const difference = (a?.[i] ?? 0) - (b?.[i] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
}

/** The website always matches the API, and unnamed clients (scripts) are left alone. */
export function isUnsupportedClient(request: FastifyRequest): boolean {
  const { platform, version } = clientInfo(request);
  if (platform !== 'android' && platform !== 'ios') return false;
  return version !== null && isOlderVersion(version, MINIMUM_SUPPORTED_CLIENT[platform]);
}
