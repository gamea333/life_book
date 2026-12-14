import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  regenerateSummaryRequestSchema,
  regenerateSummaryResponseSchema,
  summaryListQuerySchema,
  summaryListResponseSchema,
} from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/authenticate';
import { listSummaries, regenerateSummary, type RegenerateDeps } from './summaries.service';

export interface SummariesRoutesOptions {
  db: Database;
  keyService: KeyService;
  gateway: RegenerateDeps['gateway'];
}

const common = { tags: ['summaries'], security: [{ bearerAuth: [] }] };

export const summariesRoutes: FastifyPluginAsyncZod<SummariesRoutesOptions> = async (
  app,
  { db, keyService, gateway },
) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/summaries',
    {
      schema: {
        ...common,
        summary: "A diary's daily or weekly summaries in a date range",
        querystring: summaryListQuerySchema,
        response: { 200: summaryListResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => listSummaries(tx, cipher, request.query));
    },
  );

  app.post(
    '/summaries/regenerate',
    {
      schema: {
        ...common,
        summary: 'Rebuild one summary now (counts against the daily regenerate quota)',
        body: regenerateSummaryRequestSchema,
        response: { 202: regenerateSummaryResponseSchema },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      const result = await regenerateSummary({ db, gateway }, userId, request.body);
      return reply.code(202).send(result);
    },
  );
};
