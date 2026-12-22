import { AppError } from '@lifebook/shared';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { clientInfo } from '../lib/client-info';
import { isUnsupportedClient } from '../lib/minimum-client';

/** An outdated app can still sign in and read `/me`, which tells it to update (scenario M3). */
const ALWAYS_SERVED = /^\/v1\/(auth\/|me(\?|$))/;

/** Names the app and version in every log line, and turns away apps that are too old. */
export const clientVersionPlugin = fp(async (app: FastifyInstance) => {
  app.addHook('onRequest', async (request, reply) => {
    const { platform, version } = clientInfo(request);
    if (version === null) return;
    request.log = reply.log = request.log.child({ client: `${platform}/${version}` });
    if (isUnsupportedClient(request) && !ALWAYS_SERVED.test(request.url)) {
      throw new AppError('CLIENT_UPGRADE_REQUIRED', 'Update the app to continue');
    }
  });
});
