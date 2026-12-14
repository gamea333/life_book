import { withUser, type Database } from '@lifebook/db';
import { settingsResponseSchema, updateSettingsRequestSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requestMeta } from '../../lib/request-meta';
import { authOf } from '../../plugins/authenticate';
import { getSettings, updateSettings } from './settings.service';

export interface SettingsRoutesOptions {
  db: Database;
}

export const settingsRoutes: FastifyPluginAsyncZod<SettingsRoutesOptions> = async (app, { db }) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/settings',
    {
      schema: {
        tags: ['settings'],
        summary: 'Account settings: AI consent',
        security: [{ bearerAuth: [] }],
        response: { 200: settingsResponseSchema },
      },
    },
    (request) => {
      const { userId } = authOf(request);
      return withUser(db, userId, (tx) => getSettings(tx, userId));
    },
  );

  app.patch(
    '/settings',
    {
      schema: {
        tags: ['settings'],
        summary: 'Turn AI processing on or off for the account (audited)',
        description:
          'Diaries keep their own switch (`aiEnabled`); AI runs only where both are on. ' +
          'Withdrawing consent also stops queued AI work from reaching outside providers.',
        security: [{ bearerAuth: [] }],
        body: updateSettingsRequestSchema,
        response: { 200: settingsResponseSchema },
      },
    },
    (request) => {
      const { userId } = authOf(request);
      return withUser(db, userId, (tx) =>
        updateSettings(tx, userId, request.body, requestMeta(request)),
      );
    },
  );
};
