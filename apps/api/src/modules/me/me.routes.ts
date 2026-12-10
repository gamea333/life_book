import { withUser, type Database } from '@lifebook/db';
import { meResponseSchema, updateMeRequestSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/authenticate';
import { getMe, updateMe } from './me.service';

export interface MeRoutesOptions {
  db: Database;
}

export const meRoutes: FastifyPluginAsyncZod<MeRoutesOptions> = async (app, { db }) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/me',
    {
      schema: {
        tags: ['me'],
        summary: 'Current user profile',
        security: [{ bearerAuth: [] }],
        response: { 200: meResponseSchema },
      },
    },
    (request) => {
      const { userId } = authOf(request);
      return withUser(db, userId, (tx) => getMe(tx, userId));
    },
  );

  app.patch(
    '/me',
    {
      schema: {
        tags: ['me'],
        summary: 'Update display name, timezone or locale',
        security: [{ bearerAuth: [] }],
        body: updateMeRequestSchema,
        response: { 200: meResponseSchema },
      },
    },
    (request) => {
      const { userId } = authOf(request);
      return withUser(db, userId, (tx) => updateMe(tx, userId, request.body));
    },
  );
};
