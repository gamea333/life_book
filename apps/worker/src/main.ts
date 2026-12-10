import { createLogger, startTelemetry } from '@lifebook/observability';
import { ConfigError } from '@lifebook/shared';
import { Redis } from 'ioredis';
import { loadWorkerConfig } from './config';

async function main() {
  const config = loadWorkerConfig();
  const stopTelemetry = startTelemetry({
    serviceName: 'lifebook-worker',
    endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const logger = createLogger({
    service: 'worker',
    level: config.LOG_LEVEL,
    pretty: config.NODE_ENV === 'development',
  });

  // BullMQ requires maxRetriesPerRequest: null on its connections (queues arrive in phase 1.6).
  const redis = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  redis.on('ready', () => {
    logger.info('connected to redis');
  });
  redis.on('error', (err) => {
    logger.warn({ err }, 'redis connection error');
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    await redis.quit();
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
