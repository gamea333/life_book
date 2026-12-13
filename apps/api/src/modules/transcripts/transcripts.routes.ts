import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import { transcriptResponseSchema, updateTranscriptRequestSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../../plugins/authenticate';
import { getTranscript, updateTranscript } from './transcripts.service';

export interface TranscriptsRoutesOptions {
  db: Database;
  keyService: KeyService;
}

const params = z.object({ id: z.uuid() });
const common = { tags: ['entries'], security: [{ bearerAuth: [] }] };

export const transcriptsRoutes: FastifyPluginAsyncZod<TranscriptsRoutesOptions> = async (
  app,
  { db, keyService },
) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/entries/:id/transcript',
    {
      schema: {
        ...common,
        summary: "A voice or video entry's transcript, with timestamped segments",
        params,
        response: { 200: transcriptResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => getTranscript(tx, cipher, request.params.id));
    },
  );

  app.patch(
    '/entries/:id/transcript',
    {
      schema: {
        ...common,
        summary: 'Correct a transcript by hand (marks the entry insight stale)',
        params,
        body: updateTranscriptRequestSchema,
        response: { 200: transcriptResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) =>
        updateTranscript(tx, cipher, request.params.id, request.body),
      );
    },
  );
};
