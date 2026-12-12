import { PassThrough } from 'node:stream';
import type { Database } from '@lifebook/db';
import type { LiveEventMessage } from '@lifebook/jobs';
import { serverEventSchema } from '@lifebook/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { activeSession, authOf } from '../../plugins/authenticate';
import type { EventHub } from './event-hub';

export interface EventsRoutesOptions {
  db: Database;
  hub: EventHub;
  heartbeatMs: number;
}

/** Wait before reconnecting after the stream ends, sent to EventSource-style clients. */
const RETRY_MS = 3_000;

function formatEvent({ id, ...event }: LiveEventMessage): string {
  return `id: ${String(id)}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export const eventsRoutes: FastifyPluginAsyncZod<EventsRoutesOptions> = async (
  app,
  { db, hub, heartbeatMs },
) => {
  // Open streams end when the server shuts down, so closing does not wait for clients.
  const open = new Set<() => void>();
  app.addHook('preClose', (done) => {
    for (const close of open) close();
    done();
  });

  app.get(
    '/events',
    {
      preHandler: app.authenticate,
      schema: {
        tags: ['events'],
        summary: 'Live events for the signed-in user (Server-Sent Events)',
        description:
          "A `text/event-stream` of the user's live events, such as `entry.status_changed`. " +
          'Each event has an `id`, an `event` name and a JSON `data` line matching ServerEvent. ' +
          `A \`: ping\` comment arrives every ${String(heartbeatMs / 1000)} seconds. The stream ` +
          'ends when the access token expires or the device is signed out: reconnect with a ' +
          'fresh token and refetch what may have changed meanwhile.',
        security: [{ bearerAuth: [] }],
        produces: ['text/event-stream'],
        response: { 200: serverEventSchema.describe('One event, sent as the `data` line') },
      },
    },
    async (request, reply) => {
      const { userId, deviceId, tokenExpiresAt } = authOf(request);
      const stream = new PassThrough();
      const timers: NodeJS.Timeout[] = [];
      let closed = false;
      const subscribed = hub.subscribe(userId, (message) => {
        if (!closed) stream.write(formatEvent(message));
      });

      const close = () => {
        if (closed) return;
        closed = true;
        open.delete(close);
        for (const timer of timers) clearTimeout(timer);
        void subscribed.then(
          (unsubscribe) => unsubscribe(),
          () => undefined,
        );
        stream.end();
      };
      open.add(close);
      // The response closes when the client disconnects.
      reply.raw.on('close', close);
      await subscribed;

      // Each heartbeat re-checks the session, so a revoked device loses its stream (A10).
      timers.push(
        setInterval(() => {
          void activeSession(db, userId, deviceId)
            .then((session) => {
              if (session) stream.write(': ping\n\n');
              else close();
            })
            .catch((err: unknown) => {
              request.log.warn({ err }, 'event stream session check failed');
            });
        }, heartbeatMs),
        setTimeout(close, Math.max(0, tokenExpiresAt.getTime() - Date.now())),
      );

      stream.write(`retry: ${String(RETRY_MS)}\n\n`);
      return (
        reply
          .header('content-type', 'text/event-stream; charset=utf-8')
          .header('cache-control', 'no-cache, no-transform')
          .header('x-accel-buffering', 'no')
          // The response schema documents each event; Fastify streams a Readable unserialized.
          .send(stream as never)
      );
    },
  );
};
