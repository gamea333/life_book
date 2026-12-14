import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  AppError,
  diaryListResponseSchema,
  diaryResponseSchema,
  lockDiaryRequestSchema,
  patchDiaryRequestSchema,
  putDiaryRequestSchema,
  reorderDiariesRequestSchema,
} from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../../plugins/authenticate';
import { idempotencyPlugin } from '../../plugins/idempotency';
import {
  deleteDiary,
  listDiaries,
  lockDiaryWith,
  patchDiary,
  putDiary,
  reorderDiaries,
  setArchived,
} from './diaries.service';

export interface DiariesRoutesOptions {
  db: Database;
  keyService: KeyService;
}

const params = z.object({ id: z.uuid() });
const common = { tags: ['diaries'], security: [{ bearerAuth: [] }] };

export const diariesRoutes: FastifyPluginAsyncZod<DiariesRoutesOptions> = async (
  app,
  { db, keyService },
) => {
  app.addHook('preHandler', app.authenticate);
  await app.register(idempotencyPlugin, { db });

  app.get(
    '/diaries',
    {
      schema: {
        ...common,
        summary: 'List diaries (archived ones included, flagged)',
        response: { 200: diaryListResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return { items: await withUser(db, userId, (tx) => listDiaries(tx, cipher)) };
    },
  );

  app.put(
    '/diaries/reorder',
    {
      schema: {
        ...common,
        summary: 'Set the display order of diaries',
        body: reorderDiariesRequestSchema,
        response: { 200: diaryListResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return {
        items: await withUser(db, userId, (tx) => reorderDiaries(tx, cipher, request.body.ids)),
      };
    },
  );

  app.put(
    '/diaries/:id',
    {
      schema: {
        ...common,
        summary: 'Create or replace a diary (client-generated id)',
        params,
        body: putDiaryRequestSchema,
        response: { 200: diaryResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) =>
        putDiary(tx, cipher, userId, request.params.id, request.body),
      );
    },
  );

  app.patch(
    '/diaries/:id',
    {
      schema: {
        ...common,
        summary: 'Update some diary fields',
        params,
        body: patchDiaryRequestSchema,
        response: { 200: diaryResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) => patchDiary(tx, cipher, request.params.id, request.body));
    },
  );

  app.post(
    '/diaries/:id/lock',
    {
      schema: {
        ...common,
        summary: 'Lock a diary with a passphrase (client-side encryption, one-way)',
        description:
          'Stores the Argon2id parameters and a verifier the client sealed with the key it ' +
          'derived from the passphrase; neither the passphrase nor the key is sent. Only a ' +
          'diary without entries can be locked, and AI stays off in it. Entries are then ' +
          'written with `PUT /entries/{id}/locked`.',
        params,
        body: lockDiaryRequestSchema,
        response: { 200: diaryResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      return withUser(db, userId, (tx) =>
        lockDiaryWith(tx, cipher, request.params.id, request.body),
      );
    },
  );

  for (const [action, archived] of [
    ['archive', true],
    ['unarchive', false],
  ] as const) {
    app.post(
      `/diaries/:id/${action}`,
      {
        schema: {
          ...common,
          summary: archived ? 'Archive a diary' : 'Unarchive a diary',
          params,
          response: { 200: diaryResponseSchema },
        },
      },
      async (request) => {
        const { userId } = authOf(request);
        const cipher = await userCipher(keyService, userId);
        return withUser(db, userId, (tx) => setArchived(tx, cipher, request.params.id, archived));
      },
    );
  }

  app.delete(
    '/diaries/:id',
    {
      schema: {
        ...common,
        summary: 'Delete a diary and its entries (restorable for 30 days)',
        params,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      if (!(await withUser(db, userId, (tx) => deleteDiary(tx, request.params.id)))) {
        throw new AppError('NOT_FOUND', 'Diary not found');
      }
      return reply.status(204).send(null);
    },
  );
};
