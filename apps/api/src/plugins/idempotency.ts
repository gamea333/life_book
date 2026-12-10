import { createHash } from 'node:crypto';
import { schema, withUser, type Database } from '@lifebook/db';
import { AppError } from '@lifebook/shared';
import { and, eq, lt } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { authOf } from './authenticate';

const { idempotencyKeys } = schema;

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** A reservation older than this belongs to a request that died mid-flight and may be taken over. */
const ABANDONED_AFTER_MS = 60_000;
/** `response_status` while the first request is still running. */
const IN_PROGRESS = 0;

interface Reservation {
  userId: string;
  key: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    idempotency?: Reservation | undefined;
  }
}

export interface IdempotencyOptions {
  db: Database;
}

function requestHash(request: FastifyRequest): string {
  return createHash('sha256')
    .update(`${request.method} ${request.url}\n${JSON.stringify(request.body ?? null)}`)
    .digest('base64url');
}

/**
 * Idempotency-Key support (docs/SPEC.md Section 12): the first response to a key is stored and
 * replayed for retries with the same key and body; a different body is rejected. Register inside a
 * route scope after `authenticate`. Keys are kept for 24 h (purged by purge_deleted).
 */
export const idempotencyPlugin = fp((app: FastifyInstance, { db }: IdempotencyOptions) => {
  if (!app.hasRequestDecorator('idempotency')) app.decorateRequest('idempotency', undefined);

  app.addHook('preHandler', async (request: FastifyRequest, reply: FastifyReply) => {
    const key = request.headers[IDEMPOTENCY_KEY_HEADER];
    if (key === undefined || !MUTATING.has(request.method)) return;
    if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
      throw new AppError('BAD_REQUEST', 'Idempotency-Key must be 1-255 visible ASCII characters');
    }
    const { userId } = authOf(request);
    const hash = requestHash(request);

    const existing = await withUser(db, userId, async (tx) => {
      const reserved = await tx
        .insert(idempotencyKeys)
        .values({ userId, key, requestHash: hash, responseStatus: IN_PROGRESS })
        .onConflictDoNothing()
        .returning({ key: idempotencyKeys.key });
      if (reserved.length > 0) return null;

      const takenOver = await tx
        .update(idempotencyKeys)
        .set({ requestHash: hash, createdAt: new Date() })
        .where(
          and(
            eq(idempotencyKeys.key, key),
            eq(idempotencyKeys.responseStatus, IN_PROGRESS),
            lt(idempotencyKeys.createdAt, new Date(Date.now() - ABANDONED_AFTER_MS)),
          ),
        )
        .returning({ key: idempotencyKeys.key });
      if (takenOver.length > 0) return null;

      const [row] = await tx.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key));
      return row ?? null;
    });

    if (!existing) {
      request.idempotency = { userId, key };
      return;
    }
    if (existing.requestHash !== hash) throw new AppError('IDEMPOTENCY_MISMATCH');
    if (existing.responseStatus === IN_PROGRESS) throw new AppError('IDEMPOTENCY_IN_PROGRESS');

    reply.header('idempotent-replayed', 'true');
    return reply.status(existing.responseStatus).send(existing.responseBody ?? null);
  });

  app.addHook('onSend', async (request, reply, payload) => {
    const reservation = request.idempotency;
    if (!reservation) return payload;
    request.idempotency = undefined;

    const { userId, key } = reservation;
    const where = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key));
    const succeeded = reply.statusCode >= 200 && reply.statusCode < 300;
    await withUser(db, userId, async (tx) => {
      if (succeeded) {
        const body: unknown = typeof payload === 'string' && payload ? JSON.parse(payload) : null;
        await tx
          .update(idempotencyKeys)
          .set({ responseStatus: reply.statusCode, responseBody: body })
          .where(where);
      } else {
        // Errors are not cached: the client may fix the problem and retry with the same key.
        await tx.delete(idempotencyKeys).where(where);
      }
    });
    return payload;
  });
});
