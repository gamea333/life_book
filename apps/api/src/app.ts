import cookie from '@fastify/cookie';
import type { Logger } from '@lifebook/observability';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { cookieSecure, type ApiConfig } from './config';
import { generateRequestId, REQUEST_ID_HEADER } from './lib/request-id';
import { accountRoutes } from './modules/account/account.routes';
import { aiRoutes } from './modules/ai/ai.routes';
import { authRoutes } from './modules/auth/auth.routes';
import { AuthService } from './modules/auth/auth.service';
import { demoRoutes } from './modules/demo/demo.routes';
import { devicesRoutes } from './modules/devices/devices.routes';
import { diariesRoutes } from './modules/diaries/diaries.routes';
import { entriesRoutes } from './modules/entries/entries.routes';
import { eventsRoutes } from './modules/events/events.routes';
import { healthRoutes } from './modules/health/health.routes';
import { mediaRoutes } from './modules/media/media.routes';
import type { ReadinessCheck } from './modules/health/readiness';
import { meRoutes } from './modules/me/me.routes';
import { pagesRoutes } from './modules/pages/pages.routes';
import { AskCache } from './modules/ask/ask-cache';
import { askRoutes } from './modules/ask/ask.routes';
import { searchRoutes } from './modules/search/search.routes';
import { settingsRoutes } from './modules/settings/settings.routes';
import { entryProcessingRoutes } from './modules/entry-processing/entry-processing.routes';
import { summariesRoutes } from './modules/summaries/summaries.routes';
import { syncRoutes } from './modules/sync/sync.routes';
import { transcriptsRoutes } from './modules/transcripts/transcripts.routes';
import { uploadsRoutes } from './modules/uploads/uploads.routes';
import { authenticatePlugin } from './plugins/authenticate';
import { clientIpPlugin } from './plugins/client-ip';
import { clientVersionPlugin } from './plugins/client-version';
import { errorHandlerPlugin } from './plugins/error-handler';
import { openApiPlugin } from './plugins/openapi';
import { DEFAULT_RATE_LIMITS, rateLimitPlugin, type RateLimits } from './plugins/rate-limit';
import { securityPlugin } from './plugins/security';
import type { AppServices } from './services';

export interface BuildAppOptions {
  config: ApiConfig;
  services: AppServices;
  logger?: Logger;
  /** Override dependency checks (tests). */
  readinessChecks?: ReadinessCheck[];
  rateLimits?: RateLimits;
  /** Redis key prefix for rate-limit counters (tests isolate themselves with a unique one). */
  rateLimitNamespace?: string;
}

declare module 'fastify' {
  interface FastifyInstance {
    authService: AuthService;
  }
}

export async function buildApp({
  config,
  services,
  logger,
  readinessChecks,
  rateLimits = DEFAULT_RATE_LIMITS,
  rateLimitNamespace = 'lifebook-rl:',
}: BuildAppOptions): Promise<FastifyInstance> {
  const loggerInstance: FastifyBaseLogger | undefined = logger;
  const app = Fastify({
    ...(loggerInstance && { loggerInstance }),
    genReqId: generateRequestId,
    // Hop 0 is the connection itself; only that many proxies may name the client's address.
    trustProxy: (_address, hop) => hop < config.TRUST_PROXY_HOPS,
    bodyLimit: 1024 * 1024,
    // A client must finish sending its request in this time; answers (live events) may take longer.
    requestTimeout: 60_000,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.addHook('onRequest', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  await app.register(errorHandlerPlugin);
  await app.register(securityPlugin, { allowedOrigins: [config.APP_URL] });
  await app.register(clientIpPlugin, { webProxySecret: config.WEB_PROXY_SECRET });
  await app.register(clientVersionPlugin);
  await app.register(openApiPlugin, { exposeUi: config.NODE_ENV === 'development' });
  await app.register(cookie);
  await app.register(rateLimitPlugin, {
    redis: services.redis,
    nameSpace: rateLimitNamespace,
    everything: rateLimits.everything,
  });

  const { db } = services.database;
  const auth = new AuthService({
    db,
    keyService: services.keyService,
    mailer: services.mailer,
    accessTokens: services.accessTokens,
    appUrl: config.APP_URL,
    refreshTokenTtlDays: config.REFRESH_TOKEN_TTL_DAYS,
    signUp: config.SIGN_UP,
    google: services.google,
    guests: { enabled: config.GUEST_DEMO, maxAccounts: config.GUEST_MAX_ACCOUNTS },
    logger: app.log,
  });
  app.decorate('authService', auth);
  app.addHook('onClose', () => auth.drainEmails());

  await app.register(authenticatePlugin, { db, accessTokens: services.accessTokens });

  await app.register(healthRoutes, { checks: readinessChecks ?? services.readinessChecks });
  await app.register(
    async (v1) => {
      await v1.register(authRoutes, {
        prefix: '/auth',
        auth,
        botCheck: services.botCheck,
        rateLimits,
        cookieSecure: cookieSecure(config),
      });
      await v1.register(meRoutes, { db });
      await v1.register(settingsRoutes, { db });
      await v1.register(accountRoutes, {
        db,
        store: services.objectStore,
        keyService: services.keyService,
        tokens: services.exportTokens,
      });
      await v1.register(aiRoutes, { gateway: services.gateway });
      await v1.register(devicesRoutes, { db, auth, keyService: services.keyService });
      const content = { db, keyService: services.keyService };
      await v1.register(demoRoutes, content);
      await v1.register(diariesRoutes, content);
      await v1.register(entriesRoutes, content);
      await v1.register(syncRoutes, content);
      await v1.register(transcriptsRoutes, content);
      await v1.register(entryProcessingRoutes, { ...content, gateway: services.gateway });
      await v1.register(searchRoutes, {
        ...content,
        gateway: services.gateway,
        limit: rateLimits.search,
      });
      await v1.register(askRoutes, {
        ...content,
        ask: {
          db,
          redis: services.redis,
          gateway: services.gateway,
          cache: new AskCache(services.redis),
          demoAsksPerIp: config.DEMO_ASK_PER_IP_PER_DAY,
        },
        limit: rateLimits.ask,
      });
      await v1.register(pagesRoutes, content);
      await v1.register(summariesRoutes, { ...content, gateway: services.gateway });
      await v1.register(uploadsRoutes, {
        ...content,
        store: services.objectStore,
        settings: {
          partSizeBytes: config.UPLOAD_PART_SIZE_MB * 1024 * 1024,
          quotaBytes: config.USER_STORAGE_QUOTA_MB * 1024 * 1024,
        },
        initLimit: rateLimits.uploadInit,
      });
      await v1.register(mediaRoutes, {
        db,
        store: services.objectStore,
        keyService: services.keyService,
        tokens: services.playbackTokens,
      });
      await v1.register(eventsRoutes, {
        db,
        hub: services.eventHub,
        heartbeatMs: config.EVENTS_HEARTBEAT_SECONDS * 1000,
      });
    },
    { prefix: '/v1' },
  );

  return app;
}
