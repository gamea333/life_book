import type { AiGateway } from '@lifebook/ai-gateway';
import { userCipher, type KeyService } from '@lifebook/crypto';
import type { Database } from '@lifebook/db';
import { searchQuerySchema, searchResponseSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/authenticate';
import { routeRateLimit, type RateLimitRule } from '../../plugins/rate-limit';
import { search } from './search.service';

export interface SearchRoutesOptions {
  db: Database;
  keyService: KeyService;
  gateway: Pick<AiGateway, 'embed'>;
  limit: RateLimitRule;
}

export const searchRoutes: FastifyPluginAsyncZod<SearchRoutesOptions> = async (
  app,
  { db, keyService, gateway, limit },
) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/search',
    {
      schema: {
        tags: ['search'],
        summary: 'Search your diaries by keyword, meaning, or both (hybrid)',
        security: [{ bearerAuth: [] }],
        querystring: searchQuerySchema,
        response: { 200: searchResponseSchema },
      },
      // Each search embeds the query on this server's CPU.
      config: routeRateLimit(limit, (request) => authOf(request).userId),
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return search({ db, gateway, logger: request.log }, userId, cipher, request.query);
    },
  );
};
