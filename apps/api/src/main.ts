import { createLogger, startTelemetry } from '@lifebook/observability';
import { ConfigError } from '@lifebook/shared';
import { buildApp } from './app';
import { loadApiConfig } from './config';

async function main() {
  const config = loadApiConfig();
  const stopTelemetry = startTelemetry({
    serviceName: 'lifebook-api',
    endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const logger = createLogger({
    service: 'api',
    level: config.LOG_LEVEL,
    pretty: config.NODE_ENV === 'development',
  });

  const app = await buildApp({ config, logger });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    await app.close();
    await stopTelemetry();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.PORT, host: config.HOST });
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error('API failed to start:', error);
  }
  process.exit(1);
});
