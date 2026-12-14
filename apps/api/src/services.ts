import { createGateway, type AiGateway } from '@lifebook/ai-gateway';
import { KeyService, type Keyring } from '@lifebook/crypto';
import { createDatabase, createUserKeyLoader, type DatabaseConnection } from '@lifebook/db';
import type { Logger } from '@lifebook/observability';
import { ObjectStore } from '@lifebook/storage';
import { Redis } from 'ioredis';
import { readJwtPrivateKeyPem, type ApiConfig } from './config';
import { createSmtpMailer, type Mailer } from './lib/mailer';
import { EventHub } from './modules/events/event-hub';
import { EXPORT_AUDIENCE, PlaybackTokens } from './modules/media/playback-tokens';
import type { ReadinessCheck } from './modules/health/readiness';
import { AccessTokens } from './modules/auth/access-tokens';

/** Long-lived dependencies, created once per process and closed on shutdown. */
export interface AppServices {
  database: DatabaseConnection;
  redis: Redis;
  objectStore: ObjectStore;
  /** Live events from Redis pub/sub to SSE streams. */
  eventHub: EventHub;
  keyService: KeyService;
  /** AI Gateway for Ask and quota reads; the API never calls a provider directly. */
  gateway: AiGateway;
  accessTokens: AccessTokens;
  playbackTokens: PlaybackTokens;
  /** Download links for account exports. */
  exportTokens: PlaybackTokens;
  mailer: Mailer;
  readinessChecks: ReadinessCheck[];
  close: () => Promise<void>;
}

export interface CreateServicesOptions {
  keyring: Keyring;
  logger?: Logger;
  /** Override the SMTP mailer (tests use an in-memory one). */
  mailer?: Mailer;
}

export function createServices(
  config: ApiConfig,
  { keyring, logger, mailer }: CreateServicesOptions,
): AppServices {
  // Connects as lifebook_app: every query is subject to RLS.
  const database = createDatabase({ url: config.DATABASE_URL });
  database.pool.on('error', (err) => logger?.error({ err }, 'postgres pool error'));

  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1 });
  redis.on('error', (err) => logger?.warn({ err }, 'redis connection error'));

  const objectStore = new ObjectStore(config);
  const eventHub = new EventHub(redis, logger);

  const gateway = createGateway({ redis, db: database.db, env: config, ...(logger && { logger }) });

  const smtp = mailer ? undefined : createSmtpMailer(config.SMTP_URL, config.EMAIL_FROM);

  return {
    database,
    redis,
    objectStore,
    eventHub,
    keyService: new KeyService({ keyring, loadUserKey: createUserKeyLoader(database.db) }),
    gateway,
    accessTokens: new AccessTokens(readJwtPrivateKeyPem(config), config.ACCESS_TOKEN_TTL_SECONDS),
    playbackTokens: new PlaybackTokens(readJwtPrivateKeyPem(config)),
    exportTokens: new PlaybackTokens(readJwtPrivateKeyPem(config), EXPORT_AUDIENCE),
    mailer: mailer ?? (smtp as Mailer),
    readinessChecks: [
      {
        name: 'postgres',
        check: async () => {
          await database.pool.query('SELECT 1');
        },
      },
      {
        name: 'redis',
        check: async () => {
          await redis.ping();
        },
      },
      {
        name: 'storage',
        check: () => objectStore.ping(),
      },
    ],
    close: async () => {
      smtp?.close();
      objectStore.close();
      await eventHub.close();
      redis.disconnect();
      await database.close();
    },
  };
}
