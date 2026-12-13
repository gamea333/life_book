import { loadKeyringFromEnv } from '@lifebook/crypto';
import { createLogger, startTelemetry } from '@lifebook/observability';
import { ConfigError } from '@lifebook/shared';
import { buildApp } from './app';
import { loadApiConfig } from './config';
import { createServices } from './services';

async function main() {
  const config = loadApiConfig();
  const keyring = loadKeyringFromEnv();
  const stopTelemetry = startTelemetry({
    serviceName: 'lifebook-api',
    endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
  });
  const logger = createLogger({
    service: 'api',
    level: config.LOG_LEVEL,
    pretty: config.NODE_ENV === 'development',
  });

  const services = createServices(config, { keyring, logger });
  const app = await buildApp({ config, services, logger });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    await app.close();
    await services.close();
    await stopTelemetry();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.PORT, host: config.HOST });
  // Searches embed the query; load the model now rather than on the first search.
  services.gateway.warmEmbedder().then(
    () => {
      logger.info('embedding model ready');
    },
    (err: unknown) => {
      logger.warn({ err }, 'embedding model could not be loaded yet');
    },
  );
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError || error instanceof TypeError) {
    console.error(error.message);
  } else {
    console.error('API failed to start:', error);
  }
  process.exit(1);
});
