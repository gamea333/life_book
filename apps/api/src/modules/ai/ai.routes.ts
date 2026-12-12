import type { AiGateway } from '@lifebook/ai-gateway';
import { aiQuotaResponseSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { authOf } from '../../plugins/authenticate';

export interface AiRoutesOptions {
  gateway: AiGateway;
}

export const aiRoutes: FastifyPluginAsyncZod<AiRoutesOptions> = async (app, { gateway }) => {
  app.addHook('preHandler', app.authenticate);

  app.get(
    '/ai/quota',
    {
      schema: {
        tags: ['ai'],
        summary: "Today's AI allowance: what the user has spent and what is left",
        security: [{ bearerAuth: [] }],
        response: { 200: aiQuotaResponseSchema },
      },
    },
    (request) => gateway.quotas.snapshot(authOf(request).userId),
  );
};
