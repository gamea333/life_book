import swagger from '@fastify/swagger';
import scalar from '@scalar/fastify-api-reference';
import type { FastifyInstance } from 'fastify';
import fp from 'fastify-plugin';
import { jsonSchemaTransform } from 'fastify-type-provider-zod';

export interface OpenApiOptions {
  /** Serve the interactive reference UI at /docs (development only). */
  exposeUi: boolean;
}

/** OpenAPI 3.1 document generated from route Zod schemas. */
export const openApiPlugin = fp(async (app: FastifyInstance, { exposeUi }: OpenApiOptions) => {
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Lifebook API', version: '0.1.0' },
      servers: [{ url: '/' }],
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
    },
    transform: jsonSchemaTransform,
  });

  if (exposeUi) {
    await app.register(async (docs) => {
      docs.addHook('onSend', async (_request, reply) => {
        // Scalar needs inline scripts/styles; relax CSP for this route only.
        reply.removeHeader('content-security-policy');
      });
      await docs.register(scalar, { routePrefix: '/docs' });
    });
  }
});
