import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import type { Redis } from 'ioredis';

export interface RateLimitRule {
  max: number;
  windowMs: number;
}

/** Per-route limits (docs/SPEC.md Phase 1.3). Counters live in Redis so they hold across API replicas. */
export interface RateLimits {
  /** Per IP + email. */
  login: RateLimitRule;
  /** Per IP. */
  register: RateLimitRule;
  /** Per email (forgot password) or per user (resend verification): caps emails sent. */
  emailSend: RateLimitRule;
  /** Per IP. */
  refresh: RateLimitRule;
}

export const DEFAULT_RATE_LIMITS: RateLimits = {
  login: { max: 5, windowMs: 60_000 },
  register: { max: 3, windowMs: 60 * 60_000 },
  emailSend: { max: 3, windowMs: 60 * 60_000 },
  refresh: { max: 30, windowMs: 60_000 },
};

export interface RateLimitPluginOptions {
  redis: Redis;
  nameSpace: string;
}

/** Registers the limiter without a global limit; routes opt in via `config.rateLimit`. */
export const rateLimitPlugin = fp(
  async (app: FastifyInstance, { redis, nameSpace }: RateLimitPluginOptions) => {
    await app.register(rateLimit, { global: false, redis, nameSpace, skipOnError: false });
  },
);
