import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  askRequestSchema,
  askResponseSchema,
  conversationListResponseSchema,
  conversationResponseSchema,
} from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../../plugins/authenticate';
import { routeRateLimit, type RateLimitRule } from '../../plugins/rate-limit';
import { ask, type AskDeps } from './ask.service';
import { deleteConversation, getConversation, listConversations } from './conversations.service';

export interface AskRoutesOptions {
  db: Database;
  keyService: KeyService;
  ask: AskDeps;
  limit: RateLimitRule;
}

const params = z.object({ id: z.uuid() });
const common = { tags: ['ask'], security: [{ bearerAuth: [] }] };

export const askRoutes: FastifyPluginAsyncZod<AskRoutesOptions> = async (
  app,
  { db, keyService, ask: deps, limit },
) => {
  app.addHook('preHandler', app.authenticate);

  app.post(
    '/ask',
    {
      schema: {
        ...common,
        summary: 'Ask a question about your diaries; answers cite the entries they come from',
        body: askRequestSchema,
        response: { 200: askResponseSchema },
      },
      config: routeRateLimit(limit, (request) => authOf(request).userId),
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return ask(deps, { userId, ip: request.clientIp }, cipher, request.body);
    },
  );

  app.get(
    '/conversations',
    {
      schema: {
        ...common,
        summary: 'Your Ask conversations, most recent first',
        response: { 200: conversationListResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => listConversations(tx, cipher));
    },
  );

  app.get(
    '/conversations/:id',
    {
      schema: {
        ...common,
        summary: 'One conversation with its questions, answers and citations',
        params,
        response: { 200: conversationResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => getConversation(tx, cipher, request.params.id));
    },
  );

  app.delete(
    '/conversations/:id',
    {
      schema: { ...common, summary: 'Delete a conversation', params, response: { 204: z.null() } },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      await withUser(db, userId, (tx) => deleteConversation(tx, request.params.id));
      return reply.status(204).send(null);
    },
  );
};
