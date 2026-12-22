import { createGateway } from '@lifebook/ai-gateway';
import { KeyService, loadKeyringFromEnv } from '@lifebook/crypto';
import { createDatabase, createUserKeyLoader, replayRecentEvents } from '@lifebook/db';
import { JobQueues, RedisLiveEventPublisher } from '@lifebook/jobs';
import { createLogger, startTelemetry } from '@lifebook/observability';
import { ConfigError } from '@lifebook/shared';
import { ObjectStore } from '@lifebook/storage';
import { Redis } from 'ioredis';
import { loadWorkerConfig } from './config';
import { DeleteAccountProcessor } from './jobs/account/delete-account';
import { ExpireDemosProcessor } from './jobs/account/expire-demos';
import { ExpireExportsProcessor } from './jobs/account/expire-exports';
import { ExportAccountProcessor } from './jobs/account/export-account';
import { AnalyzeEntryProcessor } from './jobs/analyze-entry/analyze-entry';
import { EmbedEntryProcessor } from './jobs/embed-entry/embed-entry';
import { ExpireUploadsProcessor } from './jobs/expire-uploads';
import { DailyRollupProcessor } from './jobs/rollups/daily-rollup';
import { ScheduleRollupsProcessor } from './jobs/rollups/schedule-rollups';
import { WeeklyRollupProcessor } from './jobs/rollups/weekly-rollup';
import { ProcessMediaProcessor } from './jobs/process-media/process-media';
import { PurgeDeletedProcessor } from './jobs/purge-deleted';
import { ReapStuckProcessor, reapStuckEntries } from './jobs/reap-stuck';
import { TranscribeProcessor } from './jobs/transcribe/transcribe';
import { startBullBoard } from './runtime/bull-board';
import { OutboxRelayLoop } from './runtime/outbox-relay-loop';
import { startQueueWorkers } from './runtime/queue-workers';
import { upsertSchedules } from './runtime/schedules';

/** Longer than any delay before a job runs, and than the jobs themselves usually take. */
const REPLAY_WINDOW_MS = 15 * 60_000;

async function main() {
  const config = loadWorkerConfig();
  const keyring = loadKeyringFromEnv();
  const stopTelemetry = startTelemetry({
    serviceName: 'lifebook-worker',
    endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const logger = createLogger({
    service: 'worker',
    level: config.LOG_LEVEL,
    pretty: config.NODE_ENV === 'development',
  });

  // Connects as lifebook_app: every query is subject to RLS.
  const database = createDatabase({ url: config.DATABASE_URL });
  database.pool.on('error', (err) => {
    logger.error({ err }, 'postgres pool error');
  });
  // Producer and pub/sub commands fail fast while Redis is down, so the outbox relay retries
  // later instead of hanging. BullMQ workers need maxRetriesPerRequest: null.
  const producerRedis = new Redis(config.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
  });
  const workerRedis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  for (const redis of [producerRedis, workerRedis]) {
    redis.on('error', (err) => {
      logger.warn({ err }, 'redis connection error');
    });
  }
  const producerReady = new Promise<void>((resolve) => {
    producerRedis.once('ready', () => {
      logger.info('connected to redis');
      resolve();
    });
  });

  const store = new ObjectStore(config);
  const keyService = new KeyService({ keyring, loadUserKey: createUserKeyLoader(database.db) });
  const queues = new JobQueues(producerRedis);
  const gateway = createGateway({
    redis: producerRedis,
    db: database.db,
    env: process.env,
    logger,
  });
  logger.info({ aiMode: gateway.mode }, 'ai gateway ready');
  // The first start downloads the embedding model; jobs that need it wait for the same load.
  gateway.warmEmbedder().then(
    () => {
      logger.info('embedding model ready');
    },
    (err: unknown) => {
      logger.warn({ err }, 'embedding model could not be loaded yet');
    },
  );
  const deps = { db: database.db, logger };

  if (config.RECOVER_JOBS_ON_START) {
    // Before the relay and workers start, so nothing in Redis can be a job still running.
    await producerReady;
    const recovered = await reapStuckEntries(database.db, queues, { stuckAfterMs: 0 });
    const replayed = await replayRecentEvents(database.db, REPLAY_WINDOW_MS);
    logger.info({ ...recovered, replayed }, 'unfinished work queued again');
  }

  const relay = new OutboxRelayLoop(
    database.db,
    queues,
    new RedisLiveEventPublisher(producerRedis),
    logger,
    {
      intervalMs: config.OUTBOX_POLL_MS,
      textAnalysisDebounceMs: config.TEXT_ANALYSIS_DELAY_SECONDS * 1000,
    },
  );
  relay.start();

  const workers = startQueueWorkers(
    workerRedis,
    [
      new ProcessMediaProcessor(deps, {
        store,
        keys: keyService,
        tools: { ffmpeg: config.FFMPEG_PATH, ffprobe: config.FFPROBE_PATH },
        videoProcessing: config.VIDEO_PROCESSING,
      }),
      new TranscribeProcessor(deps, {
        store,
        keys: keyService,
        gateway,
        tools: { ffmpeg: config.FFMPEG_PATH, ffprobe: config.FFPROBE_PATH },
      }),
      new AnalyzeEntryProcessor(deps, { keys: keyService, gateway }),
      new EmbedEntryProcessor(deps, { keys: keyService, gateway }),
      new PurgeDeletedProcessor(deps, store),
      new ExportAccountProcessor(deps, { store, keys: keyService }),
      new DeleteAccountProcessor(deps, store),
      new ExpireDemosProcessor(deps),
      new ExpireExportsProcessor(deps, store),
      new ExpireUploadsProcessor(deps, store),
      new ReapStuckProcessor(deps, queues),
      new ScheduleRollupsProcessor(deps, queues),
      new DailyRollupProcessor(deps, { keys: keyService, gateway }),
      new WeeklyRollupProcessor(deps, { keys: keyService, gateway }),
    ],
    logger,
  );
  upsertSchedules(queues).catch((err: unknown) => {
    logger.error({ err }, 'could not create job schedules');
  });

  const board =
    config.NODE_ENV === 'development'
      ? await startBullBoard(queues, config.BULL_BOARD_PORT)
      : undefined;
  if (board) logger.info(`bull board at http://127.0.0.1:${String(config.BULL_BOARD_PORT)}/queues`);

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    await relay.stop();
    await workers.close();
    await board?.close();
    await queues.close();
    store.close();
    producerRedis.disconnect();
    workerRedis.disconnect();
    await database.close();
    await stopTelemetry();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  logger.info('worker started');
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error('Worker failed to start:', error);
  }
  process.exit(1);
});
