import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  AppError,
  checkContentLimits,
  ENTRY_CONTENT_MAX_BYTES,
  entryResponseSchema,
  patchEntryRequestSchema,
  putEntryRequestSchema,
  putLockedEntryRequestSchema,
} from '@lifebook/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../../plugins/authenticate';
import { idempotencyPlugin } from '../../plugins/idempotency';
import { deleteEntry, getEntry, patchEntry, putLockedEntry, putTextEntry } from './entries.service';

export interface EntriesRoutesOptions {
  db: Database;
  keyService: KeyService;
}

const params = z.object({ id: z.uuid() });
const common = { tags: ['entries'], security: [{ bearerAuth: [] }] };

/** Runs before schema validation so hostile documents never reach the recursive validator. */
async function enforceContentLimits(request: FastifyRequest): Promise<void> {
  const body = request.body as { content?: unknown } | null | undefined;
  if (body?.content === undefined) return;
  const violation = checkContentLimits(body.content);
  if (violation === 'too_large') {
    throw new AppError(
      'ENTRY_TOO_LARGE',
      `Entry content is limited to ${String(ENTRY_CONTENT_MAX_BYTES / 1024)} KB`,
    );
  }
  if (violation === 'too_deep') {
    throw new AppError('VALIDATION_FAILED', 'Entry content is nested too deeply', [
      { path: 'body.content', message: 'Nested too deeply' },
    ]);
  }
}

export const entriesRoutes: FastifyPluginAsyncZod<EntriesRoutesOptions> = async (
  app,
  { db, keyService },
) => {
  app.addHook('preHandler', app.authenticate);
  await app.register(idempotencyPlugin, { db });

  app.put(
    '/entries/:id',
    {
      preValidation: enforceContentLimits,
      schema: {
        ...common,
        summary: 'Create or update a text entry (client-generated id, autosave)',
        params,
        body: putEntryRequestSchema,
        response: { 200: entryResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) =>
        putTextEntry(tx, cipher, userId, request.params.id, request.body, new Date()),
      );
    },
  );

  app.put(
    '/entries/:id/locked',
    {
      schema: {
        ...common,
        summary: 'Create or update an entry of a locked diary (client-encrypted)',
        description:
          '`lockedContent` is the title and content sealed on the client with the diary key; ' +
          'the server stores it as is. The entry is `LOCKED`: it is never transcribed, ' +
          'analysed, indexed or summarised, and cannot move to another diary.',
        params,
        body: putLockedEntryRequestSchema,
        response: { 200: entryResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) =>
        putLockedEntry(tx, cipher, userId, request.params.id, request.body, new Date()),
      );
    },
  );

  app.get(
    '/entries/:id',
    {
      schema: {
        ...common,
        summary: 'Entry detail',
        params,
        response: { 200: entryResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => getEntry(tx, cipher, request.params.id));
    },
  );

  app.patch(
    '/entries/:id',
    {
      schema: {
        ...common,
        summary: 'Move an entry to another diary or date, or edit its title or note',
        params,
        body: patchEntryRequestSchema,
        response: { 200: entryResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) =>
        patchEntry(tx, cipher, userId, request.params.id, request.body, new Date()),
      );
    },
  );

  app.delete(
    '/entries/:id',
    {
      schema: {
        ...common,
        summary: 'Delete an entry (restorable for 30 days)',
        params,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      if (!(await withUser(db, userId, (tx) => deleteEntry(tx, request.params.id)))) {
        throw new AppError('NOT_FOUND', 'Entry not found');
      }
      return reply.status(204).send(null);
    },
  );
};
