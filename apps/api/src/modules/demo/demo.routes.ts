import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import { sampleEntriesResponseSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/authenticate';
import { addSampleEntries } from './sample-entries.service';

export interface DemoRoutesOptions {
  db: Database;
  keyService: KeyService;
}

export const demoRoutes: FastifyPluginAsyncZod<DemoRoutesOptions> = async (
  app,
  { db, keyService },
) => {
  app.post(
    '/demo/samples',
    {
      schema: {
        tags: ['demo'],
        summary: 'Add a diary of sample entries to a guest account',
        description:
          'Guests only (others get 403). The entries come already analysed, so adding them ' +
          'spends no text-model budget. Calling it again adds nothing new.',
        security: [{ bearerAuth: [] }],
        response: { 200: sampleEntriesResponseSchema },
      },
      preHandler: app.authenticate,
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => addSampleEntries(tx, cipher, userId, new Date()));
    },
  );
};
