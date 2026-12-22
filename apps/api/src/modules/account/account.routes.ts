import { pipeline } from 'node:stream';
import { createDecryptStream, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  AppError,
  deleteAccountRequestSchema,
  exportListResponseSchema,
  exportResponseSchema,
  exportTokenResponseSchema,
} from '@lifebook/shared';
import type { ObjectStore } from '@lifebook/storage';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requestMeta } from '../../lib/request-meta';
import { authOf } from '../../plugins/authenticate';
import { REFRESH_COOKIE } from '../auth/refresh-cookie';
import type { PlaybackTokens } from '../media/playback-tokens';
import { deleteAccount } from './account-deletion.service';
import {
  getExport,
  listExports,
  requestExport,
  requireDownloadableExport,
  toExportResponse,
} from './account-exports.service';

export interface AccountRoutesOptions {
  db: Database;
  store: ObjectStore;
  keyService: KeyService;
  tokens: PlaybackTokens;
}

const exportParams = z.object({ id: z.uuid() });
const accepted = { 202: z.object({ status: z.literal('deleting') }) };

export const accountRoutes: FastifyPluginAsyncZod<AccountRoutesOptions> = async (
  app,
  { db, store, keyService, tokens },
) => {
  const bearer = { security: [{ bearerAuth: [] }] };

  app.post(
    '/account/export',
    {
      schema: {
        tags: ['account'],
        summary: 'Export everything in the account as a ZIP',
        description:
          'Answers 202 with the export, built in the background: JSON of all diaries, entries, ' +
          'transcripts and summaries, a Markdown file per day and the media files. An ' +
          '`export.ready` live event follows. While one is being built, asking again returns ' +
          'it. The ZIP can be downloaded for 24 hours.',
        ...bearer,
        response: { 202: exportResponseSchema },
      },
      preHandler: app.authenticate,
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      const created = await withUser(db, userId, (tx) =>
        requestExport(tx, userId, requestMeta(request)),
      );
      return reply.status(202).send(created);
    },
  );

  app.get(
    '/account/exports',
    {
      schema: {
        tags: ['account'],
        summary: 'Recent exports, newest first',
        ...bearer,
        response: { 200: exportListResponseSchema },
      },
      preHandler: app.authenticate,
    },
    async (request) => {
      const { userId } = authOf(request);
      return { items: await withUser(db, userId, (tx) => listExports(tx)) };
    },
  );

  app.get(
    '/account/exports/:id',
    {
      schema: {
        tags: ['account'],
        summary: 'Status of one export',
        ...bearer,
        params: exportParams,
        response: { 200: exportResponseSchema },
      },
      preHandler: app.authenticate,
    },
    async (request) => {
      const { userId } = authOf(request);
      return toExportResponse(await withUser(db, userId, (tx) => getExport(tx, request.params.id)));
    },
  );

  app.get(
    '/account/exports/:id/token',
    {
      schema: {
        tags: ['account'],
        summary: 'A 5-minute download token for a ready export',
        ...bearer,
        params: exportParams,
        response: { 200: exportTokenResponseSchema },
      },
      preHandler: app.authenticate,
    },
    async (request) => {
      const { userId } = authOf(request);
      const row = await withUser(db, userId, (tx) =>
        requireDownloadableExport(tx, request.params.id),
      );
      const { token, expiresAt } = await tokens.sign({ userId, assetId: row.id });
      return { token, expiresAt: expiresAt.toISOString() };
    },
  );

  app.get(
    '/account/exports/:id/file',
    {
      schema: {
        tags: ['account'],
        summary: 'Download an export, decrypted',
        description: 'Authorised by the download token in `t`, not by a bearer header.',
        params: exportParams,
        querystring: z.object({ t: z.string().optional() }),
      },
    },
    async (request, reply) => {
      const { t: token } = request.query;
      if (!token) throw new AppError('AUTH_REQUIRED');
      const claims = await tokens.verify(token);
      if (claims.assetId !== request.params.id) throw new AppError('AUTH_REQUIRED');

      const row = await withUser(db, claims.userId, (tx) =>
        requireDownloadableExport(tx, claims.assetId),
      );
      const [keys, object] = await Promise.all([
        keyService.getUserKeys(claims.userId),
        store.getObject(row.storageKey),
      ]);
      if (!object) throw new AppError('NOT_FOUND', 'This export is no longer stored');
      const day = row.createdAt.toISOString().slice(0, 10);
      reply
        .header('content-type', 'application/zip')
        .header('content-disposition', `attachment; filename="lifebook-export-${day}.zip"`)
        .header('cache-control', 'private, no-store')
        .header('x-content-type-options', 'nosniff');
      if (row.sizeBytes !== null) reply.header('content-length', String(row.sizeBytes));
      const plaintext = createDecryptStream({ key: keys.media, assetId: row.id });
      // A storage or decryption error ends the response early; the browser sees a failed download.
      pipeline(object.body, plaintext, () => undefined);
      return reply.send(plaintext);
    },
  );

  app.post(
    '/account/delete',
    {
      schema: {
        tags: ['account'],
        summary: 'Delete the account and everything in it',
        description:
          'Needs the password again. Guests leave it out; so do people who only sign in with Google, ' +
          'who must have signed in within 10 minutes (403 `RECENT_SIGN_IN_REQUIRED`). Every device is signed out and the account key is ' +
          'destroyed at once, so nothing stored can be decrypted any more; rows and files ' +
          'are then removed in the background. A wrong password answers 403.',
        ...bearer,
        body: deleteAccountRequestSchema,
        response: accepted,
      },
      preHandler: app.authenticate,
    },
    async (request, reply) => {
      const { userId, deviceId } = authOf(request);
      await deleteAccount(db, { userId, deviceId }, request.body.password, requestMeta(request));
      keyService.evict(userId);
      void reply.clearCookie(REFRESH_COOKIE, { path: '/v1/auth' });
      return reply.status(202).send({ status: 'deleting' });
    },
  );
};
