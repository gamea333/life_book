import type { KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  dayPageResponseSchema,
  localDateSchema,
  pageListResponseSchema,
  pageRangeQuerySchema,
} from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userCipher } from '../../lib/user-cipher';
import { authOf } from '../../plugins/authenticate';
import { getPage, listPages } from './pages.service';

export interface PagesRoutesOptions {
  db: Database;
  keyService: KeyService;
}

const common = { tags: ['pages'], security: [{ bearerAuth: [] }] };

export const pagesRoutes: FastifyPluginAsyncZod<PagesRoutesOptions> = async (
  app,
  { db, keyService },
) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/diaries/:id/pages',
    {
      schema: {
        ...common,
        summary: 'Dates with entries in a range, with counts and summary flags',
        params: z.object({ id: z.uuid() }),
        querystring: pageRangeQuerySchema,
        response: { 200: pageListResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      return withUser(db, userId, (tx) => listPages(tx, request.params.id, request.query));
    },
  );

  app.get(
    '/diaries/:id/pages/:date',
    {
      schema: {
        ...common,
        summary: "One day's entries in capture order, with the daily summary",
        params: z.object({ id: z.uuid(), date: localDateSchema }),
        response: { 200: dayPageResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) =>
        getPage(tx, cipher, request.params.id, request.params.date),
      );
    },
  );
};
