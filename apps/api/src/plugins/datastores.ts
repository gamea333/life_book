import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { Redis } from 'ioredis';
import pg from 'pg';
import type { ReadinessCheck } from '../modules/health/readiness';

declare module 'fastify' {
  interface FastifyInstance {
    pg: pg.Pool;
    redis: Redis;
  }
}

export interface DatastoreOptions {
  databaseUrl: string;
  redisUrl: string;
}

/** Postgres pool + Redis client, closed with the app. */
export const datastoresPlugin = fp((app: FastifyInstance, options: DatastoreOptions) => {
  const pool = new pg.Pool({
    connectionString: options.databaseUrl,
    max: 10,
    connectionTimeoutMillis: 2_000,
  });
  pool.on('error', (err) => {
    app.log.error({ err }, 'postgres pool error');
  });

  const redis = new Redis(options.redisUrl, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  });
  redis.on('error', (err) => {
    app.log.warn({ err }, 'redis connection error');
  });

  app.decorate('pg', pool);
  app.decorate('redis', redis);

  app.addHook('onReady', async () => {
    // Do not block startup if Redis is down: ioredis keeps reconnecting and /readyz reports it.
    redis.connect().catch(() => undefined);
  });
  app.addHook('onClose', async () => {
    redis.disconnect();
    await pool.end();
  });
});

export function datastoreChecks(app: FastifyInstance): ReadinessCheck[] {
  return [
    {
      name: 'postgres',
      check: async () => {
        await app.pg.query('SELECT 1');
      },
    },
    {
      name: 'redis',
      check: async () => {
        await app.redis.ping();
      },
    },
  ];
}
