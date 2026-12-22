import { userCipher, type KeyService } from '@lifebook/crypto';
import { withUser, type Database } from '@lifebook/db';
import { AppError, deviceListResponseSchema, pushTokenRequestSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requestMeta } from '../../lib/request-meta';
import { authOf } from '../../plugins/authenticate';
import type { AuthService } from '../auth/auth.service';
import { listDevices, setPushToken } from './devices.service';

export interface DevicesRoutesOptions {
  db: Database;
  auth: AuthService;
  keyService: KeyService;
}

export const devicesRoutes: FastifyPluginAsyncZod<DevicesRoutesOptions> = async (
  app,
  { db, auth, keyService },
) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/devices',
    {
      schema: {
        tags: ['devices'],
        summary: 'Signed-in devices',
        security: [{ bearerAuth: [] }],
        response: { 200: deviceListResponseSchema },
      },
    },
    async (request) => {
      const { userId, deviceId } = authOf(request);
      return { items: await withUser(db, userId, (tx) => listDevices(tx, deviceId)) };
    },
  );

  app.put(
    '/devices/current/push-token',
    {
      schema: {
        tags: ['devices'],
        summary: "Register this phone's push token; send it again whenever it changes",
        security: [{ bearerAuth: [] }],
        body: pushTokenRequestSchema,
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { userId, deviceId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      await withUser(db, userId, (tx) => setPushToken(tx, cipher, deviceId, request.body.token));
      return reply.status(204).send(null);
    },
  );

  app.delete(
    '/devices/current/push-token',
    {
      schema: {
        tags: ['devices'],
        summary: 'Stop push notifications on this phone',
        security: [{ bearerAuth: [] }],
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { userId, deviceId } = authOf(request);
      const cipher = await userCipher(keyService, userId);
      await withUser(db, userId, (tx) => setPushToken(tx, cipher, deviceId, null));
      return reply.status(204).send(null);
    },
  );

  app.delete(
    '/devices/:id',
    {
      schema: {
        tags: ['devices'],
        summary: 'Sign out a device',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.uuid() }),
        response: { 204: z.null().describe('No content') },
      },
    },
    async (request, reply) => {
      const { userId } = authOf(request);
      // RLS makes another user's device indistinguishable from a missing one (scenario P3).
      if (!(await auth.revokeDevice(userId, request.params.id, requestMeta(request)))) {
        throw new AppError('NOT_FOUND');
      }
      return reply.status(204).send(null);
    },
  );
};
