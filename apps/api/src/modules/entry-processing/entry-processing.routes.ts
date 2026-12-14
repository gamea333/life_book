import type { AiGateway } from '@lifebook/ai-gateway';
import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  entryInsightResponseSchema,
  reanalyzeEntryResponseSchema,
  retryEntryResponseSchema,
} from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../../plugins/authenticate';
import { getInsight, reanalyzeEntry, retryEntry } from './entry-processing.service';

export interface EntryProcessingRoutesOptions {
  db: Database;
  keyService: KeyService;
  gateway: AiGateway;
}

const params = z.object({ id: z.uuid() });
const common = { tags: ['entries'], security: [{ bearerAuth: [] }] };

/** An entry's analysis, and the actions that rerun its pipeline (ENT-6, ENT-7). */
export const entryProcessingRoutes: FastifyPluginAsyncZod<EntryProcessingRoutesOptions> = async (
  app,
  { db, keyService, gateway },
) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/entries/:id/insight',
    {
      schema: {
        ...common,
        summary: "An entry's insight: summary, events, mood, tags, people, places",
        params,
        response: { 200: entryInsightResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => getInsight(tx, cipher, request.params.id));
    },
  );

  app.post(
    '/entries/:id/retry',
    {
      schema: {
        ...common,
        summary: 'Retry a failed voice or video entry from its last finished step',
        params,
        response: { 202: retryEntryResponseSchema },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      const result = await withUser(db, userId, (tx) => retryEntry(tx, request.params.id));
      return reply.code(202).send(result);
    },
  );

  app.post(
    '/entries/:id/reanalyze',
    {
      schema: {
        ...common,
        summary: 'Analyse an entry again (counts against the daily reanalyze quota)',
        params,
        response: { 202: reanalyzeEntryResponseSchema },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      const result = await reanalyzeEntry({ db, gateway }, userId, request.params.id);
      return reply.code(202).send(result);
    },
  );
};
