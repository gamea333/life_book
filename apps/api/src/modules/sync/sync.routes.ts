import { userCipher, type KeyService } from '@lifebook/crypto';
import type { Database } from '@lifebook/db';
import { syncQuerySchema, syncResponseSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/authenticate';
import { sync } from './sync.service';

export interface SyncRoutesOptions {
  db: Database;
  keyService: KeyService;
}

export const syncRoutes: FastifyPluginAsyncZod<SyncRoutesOptions> = async (
  app,
  { db, keyService },
) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/sync',
    {
      schema: {
        tags: ['sync'],
        summary: 'Changes since the last sync, for clients that work offline',
        description:
          'Without a cursor: everything the user has. With one: diaries, entries and summaries ' +
          'changed after it, including deletions. Repeat while `hasMore`. A cursor older than 30 ' +
          'days gives 410 `SYNC_RESET_REQUIRED`: start again without one, and drop local copies ' +
          'that do not come back.',
        security: [{ bearerAuth: [] }],
        querystring: syncQuerySchema,
        response: { 200: syncResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return sync(db, cipher, userId, request.query, new Date());
    },
  );
};
