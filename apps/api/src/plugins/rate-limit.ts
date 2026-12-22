import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Redis } from 'ioredis';

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

/** Per-route limits (docs/SPEC.md Phase 1.3). Counters live in Redis so they hold across API replicas. */
export interface RateLimits {
  /** Per IP, on every route without a limit of its own: stops runaway clients and scrapers. */
  everything: RateLimitRule;
  /** Per IP + email. */
  login: RateLimitRule;
  /** Per IP. */
  register: RateLimitRule;
  /** Per IP: sign-ins with Google. */
  google: RateLimitRule;
  /** Per IP: guest demos started. */
  guest: RateLimitRule;
  /** Per email (forgot password) or per user (resend verification): caps emails sent. */
  emailSend: RateLimitRule;
  /** Per IP. */
  refresh: RateLimitRule;
  /** Per user: starting uploads (each reserves storage and a multipart upload). */
  uploadInit: RateLimitRule;
  /** Per user: searches (each embeds the query on the API's CPU). */
  search: RateLimitRule;
  /** Per user: Ask requests (cheap ones too; the daily AI quota caps model calls separately). */
  ask: RateLimitRule;
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  everything: { max: 1_200, windowMs: 60_000 },
  login: { max: 5, windowMs: 60_000 },
  register: { max: 3, windowMs: 60 * 60_000 },
  google: { max: 10, windowMs: 60_000 },
  guest: { max: 5, windowMs: 60 * 60_000 },
  emailSend: { max: 3, windowMs: 60 * 60_000 },
  refresh: { max: 30, windowMs: 60_000 },
  uploadInit: { max: 60, windowMs: 60 * 60_000 },
  search: { max: 60, windowMs: 60_000 },
  ask: { max: 20, windowMs: 60_000 },
};

/** Route config applying `rule`, counted per `key` (runs after authentication). */
export const routeRateLimit = (rule: RateLimitRule, key: (request: FastifyRequest) => string) => ({
  rateLimit: {
    max: rule.max,
    timeWindow: rule.windowMs,
    keyGenerator: key,
    hook: 'preHandler' as const,
    // Sign-in, email and AI limits protect accounts and budgets: without Redis, refuse.
    skipOnError: false,
  },
});

export interface RateLimitPluginOptions {
  redis: Redis;
  nameSpace: string;
  everything: RateLimitRule;
}

/** One generous limit for every route; sensitive routes set their own in `config.rateLimit`. */
export const rateLimitPlugin = fp(
  async (app: FastifyInstance, { redis, nameSpace, everything }: RateLimitPluginOptions) => {
    await app.register(rateLimit, {
      global: true,
      max: everything.max,
      timeWindow: everything.windowMs,
      keyGenerator: (request) => request.clientIp,
      redis,
      nameSpace,
      // Reading and writing a diary goes on while Redis is away.
      skipOnError: true,
    });
  },
);
