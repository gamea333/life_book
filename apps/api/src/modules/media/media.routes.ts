import { Readable } from 'node:stream';
import { MEDIA_HEADER_BYTES, parseMediaHeader, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import { AppError, mediaListResponseSchema, playbackTokenResponseSchema } from '@lifebook/shared';
import type { ObjectStore } from '@lifebook/storage';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { authOf } from '../../plugins/authenticate';
import { parseByteRange } from './byte-range';
import { decryptedRange } from './decrypted-range';
import { listEntryMedia, requirePlayableAsset } from './media.service';
import type { PlaybackTokens } from './playback-tokens';

export interface MediaRoutesOptions {
  db: Database;
  store: ObjectStore;
  keyService: KeyService;
  tokens: PlaybackTokens;
}

const assetParams = z.object({ assetId: z.uuid() });

export const mediaRoutes: FastifyPluginAsyncZod<MediaRoutesOptions> = async (
  app,
  { db, store, keyService, tokens },
) => {
  app.get(
    '/entries/:entryId/media',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['media'],
        summary: "An entry's playable files",
        description:
          'The processed audio, video and poster of a voice or video entry. Empty until ' +
          'processing has finished.',
        security: [{ bearerAuth: [] }],
        params: z.object({ entryId: z.uuid() }),
        response: { 200: mediaListResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const items = await withUser(db, userId, (tx) => listEntryMedia(tx, request.params.entryId));
      return { items };
    },
  );

  app.get(
    '/media/:assetId/token',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['media'],
        summary: 'A 5-minute playback token for one media file',
        description:
          'Players cannot send an Authorization header, so streaming takes this token as the ' +
          '`t` query parameter of `/v1/media/{assetId}/stream`. Ask for a new one when it expires.',
        security: [{ bearerAuth: [] }],
        params: assetParams,
        response: { 200: playbackTokenResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      const { assetId } = request.params;
      await withUser(db, userId, (tx) => requirePlayableAsset(tx, assetId));
      const { token, expiresAt } = await tokens.sign({ userId, assetId });
      return { token, expiresAt: expiresAt.toISOString() };
    },
  );

  app.get(
    '/media/:assetId/stream',
    {
      schema: {
        tags: ['media'],
        summary: 'Stream a media file, decrypted, with Range support',
        description:
          'Authorised by the playback token in `t`, not by a bearer header. Answers `200` with ' +
          'the whole file, or `206` with the bytes of a single `Range: bytes=…` request, so ' +
          'players can seek. A range past the end answers `416`.',
        params: assetParams,
        querystring: z.object({ t: z.string().optional() }),
      },
    },
    async (request, reply) => {
      const { t: token } = request.query;
      if (!token) throw new AppError('AUTH_REQUIRED');
      const claims = await tokens.verify(token);
      if (claims.assetId !== request.params.assetId) throw new AppError('AUTH_REQUIRED');

      const asset = await withUser(db, claims.userId, (tx) =>
        requirePlayableAsset(tx, claims.assetId),
      );
      const [keys, head] = await Promise.all([
        keyService.getUserKeys(claims.userId),
        store.getObjectRange(asset.storageKey, 0, MEDIA_HEADER_BYTES - 1),
      ]);
      if (!head) throw new AppError('NOT_FOUND', 'Media not found');
      const header = parseMediaHeader(head);
      const size = header.plaintextSize;

      reply
        .header('content-type', asset.mime)
        .header('accept-ranges', 'bytes')
        // Never stored by shared caches; a seek just asks again.
        .header('cache-control', 'private, no-store')
        .header('x-content-type-options', 'nosniff')
        // Players on the web app's origin embed this; the token is what protects it.
        .header('cross-origin-resource-policy', 'cross-origin');

      const range = parseByteRange(request.headers.range, size);
      if (range.kind === 'unsatisfiable') {
        return reply
          .code(416)
          .header('content-range', `bytes */${String(size)}`)
          .send();
      }
      const start = range.kind === 'partial' ? range.start : 0;
      const end = range.kind === 'partial' ? range.end : size - 1;
      if (range.kind === 'partial') {
        reply
          .code(206)
          .header('content-range', `bytes ${String(start)}-${String(end)}/${String(size)}`);
      }
      reply.header('content-length', String(size === 0 ? 0 : end - start + 1));
      if (size === 0) return reply.send();

      const body = decryptedRange(
        { store, storageKey: asset.storageKey, assetId: asset.id, mediaKey: keys.media, header },
        start,
        end,
      );
      return reply.send(Readable.from(body));
    },
  );
};
