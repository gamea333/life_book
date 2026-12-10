import { withUser, type Database } from '@lifebook/db';
import { AppError, deviceListResponseSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requestMeta } from '../../lib/request-meta';
import { authOf } from '../../plugins/authenticate';
import type { AuthService } from '../auth/auth.service';
import { listDevices } from './devices.service';

export interface DevicesRoutesOptions {
  db: Database;
  auth: AuthService;
}

export const devicesRoutes: FastifyPluginAsyncZod<DevicesRoutesOptions> = async (
  app,
  { db, auth },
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
