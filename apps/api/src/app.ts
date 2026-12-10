import type { Logger } from '@lifebook/observability';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import type { ApiConfig } from './config';
import { generateRequestId, REQUEST_ID_HEADER } from './lib/request-id';
import { healthRoutes } from './modules/health/health.routes';
import type { ReadinessCheck } from './modules/health/readiness';
import { datastoreChecks, datastoresPlugin } from './plugins/datastores';
import { errorHandlerPlugin } from './plugins/error-handler';
import { openApiPlugin } from './plugins/openapi';
import { securityPlugin } from './plugins/security';

export interface BuildAppOptions {
  config: ApiConfig;
  logger?: Logger;
  /** Override dependency checks (tests). When omitted, real Postgres/Redis connections are opened. */
  readinessChecks?: ReadinessCheck[];
}

export async function buildApp({
  config,
  logger,
  readinessChecks,
}: BuildAppOptions): Promise<FastifyInstance> {
  const loggerInstance: FastifyBaseLogger | undefined = logger;
  const app = Fastify({
    ...(loggerInstance && { loggerInstance }),
    genReqId: generateRequestId,
    bodyLimit: 1024 * 1024,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  await app.register(errorHandlerPlugin);
  await app.register(securityPlugin, { allowedOrigins: [config.APP_URL] });
  await app.register(openApiPlugin, { exposeUi: config.NODE_ENV === 'development' });

  let checks = readinessChecks;
  if (!checks) {
    await app.register(datastoresPlugin, {
      databaseUrl: config.DATABASE_URL,
      redisUrl: config.REDIS_URL,
    });
    checks = datastoreChecks(app);
  }

  await app.register(healthRoutes, { checks });

  return app;
}
