import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { createDatabase, type Database, type DatabasePool } from '@lifebook/db';
import { Redis } from 'ioredis';
import type { ReadinessCheck } from '../modules/health/readiness';

declare module 'fastify' {
  interface FastifyInstance {
    db: Database;
    pg: DatabasePool;
    redis: Redis;
  }
}

export interface DatastoreOptions {
  databaseUrl: string;
  redisUrl: string;
}

/** Postgres (Drizzle, as the RLS-restricted app role) + Redis client, closed with the app. */
export const datastoresPlugin = fp((app: FastifyInstance, options: DatastoreOptions) => {
  const { db, pool, close } = createDatabase({ url: options.databaseUrl });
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

  app.decorate('db', db);
  app.decorate('pg', pool);
  app.decorate('redis', redis);

  app.addHook('onReady', async () => {
    // Do not block startup if Redis is down: ioredis keeps reconnecting and /readyz reports it.
    redis.connect().catch(() => undefined);
  });
  app.addHook('onClose', async () => {
    redis.disconnect();
    await close();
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
