import type { KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import {
  createUploadRequestSchema,
  partUrlsRequestSchema,
  partUrlsResponseSchema,
  uploadResponseSchema,
} from '@lifebook/shared';
import type { ObjectStore } from '@lifebook/storage';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { userCipher } from '../../lib/user-cipher';
import { authOf } from '../../plugins/authenticate';
import { idempotencyPlugin } from '../../plugins/idempotency';
import { routeRateLimit, type RateLimitRule } from '../../plugins/rate-limit';
import {
  abortUpload,
  completeUpload,
  createUpload,
  getUpload,
  partUrls,
  type UploadSettings,
} from './uploads.service';

export interface UploadsRoutesOptions {
  db: Database;
  keyService: KeyService;
  store: ObjectStore;
  settings: UploadSettings;
  initLimit: RateLimitRule;
}

const params = z.object({ id: z.uuid() });
const common = { tags: ['uploads'], security: [{ bearerAuth: [] }] };

/**
 * Direct-to-storage resumable uploads for voice and video entries (docs/SPEC.md Section 9.3,
 * ADR 0005): the API hands out presigned part URLs and never proxies file bytes.
 */
export const uploadsRoutes: FastifyPluginAsyncZod<UploadsRoutesOptions> = async (
  app,
  { db, keyService, store, settings, initLimit },
) => {
  app.addHook('preHandler', app.authenticate);
  await app.register(idempotencyPlugin, { db });

  app.post(
    '/uploads',
    {
      preHandler: app.requireVerifiedEmail,
      config: routeRateLimit(initLimit, (request) => authOf(request).userId),
      schema: {
        ...common,
        summary: 'Start or resume the upload of a voice or video entry (creates the entry)',
        body: createUploadRequestSchema,
        response: { 200: uploadResponseSchema, 201: uploadResponseSchema },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      const { upload, created } = await withUser(db, userId, (tx) =>
        createUpload(tx, { store, settings }, cipher, userId, request.body, new Date()),
      );
      return reply.status(created ? 201 : 200).send(upload);
    },
  );

  app.get(
    '/uploads/:id',
    {
      schema: {
        ...common,
        summary: 'Upload state for resuming: stored parts and URLs for the missing ones',
        params,
        response: { 200: uploadResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      return withUser(db, userId, (tx) => getUpload(tx, store, request.params.id, new Date()));
    },
  );

  app.post(
    '/uploads/:id/parts',
    {
      schema: {
        ...common,
        summary: 'Fresh presigned URLs for parts (URLs expire after an hour)',
        params,
        body: partUrlsRequestSchema,
        response: { 200: partUrlsResponseSchema },
      },
    },
    async (request) => {
      const { userId } = authOf(request);
      return withUser(db, userId, (tx) =>
        partUrls(tx, store, request.params.id, request.body.partNumbers, new Date()),
      );
    },
  );

  app.post(
    '/uploads/:id/complete',
    {
      schema: {
        ...common,
        summary: 'Assemble the parts and queue the entry for processing',
        params,
        response: { 202: uploadResponseSchema },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      const upload = await withUser(db, userId, (tx) =>
        completeUpload(tx, store, request.params.id, new Date()),
      );
      return reply.status(202).send(upload);
    },
  );

  app.delete(
    '/uploads/:id',
    {
      schema: {
        ...common,
        summary: 'Cancel an upload in progress',
        params,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      await withUser(db, userId, (tx) => abortUpload(tx, store, request.params.id));
      return reply.status(204).send(null);
    },
  );
};
