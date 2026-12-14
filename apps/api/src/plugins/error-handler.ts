import { AiQuotaExceededError, DeferredError } from '@lifebook/ai-gateway';
import {
  AppError,
  ERROR_CODES,
  PROBLEM_CONTENT_TYPE,
  VersionConflictError,
  type ErrorCode,
  type Problem,
} from '@lifebook/shared';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

const STATUS_TO_CODE: Partial<Record<number, ErrorCode>> = {
  404: 'NOT_FOUND',
  415: 'UNSUPPORTED_MEDIA_TYPE',
  429: 'RATE_LIMITED',
};

function sendProblem(
  request: FastifyRequest,
  reply: FastifyReply,
  status: number,
  code: ErrorCode,
  extra: Pick<Problem, 'detail' | 'errors' | 'currentVersion'> = {},
) {
  const problem: Problem = {
    type: `https://lifebook.dev/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title: code,
    status,
    code,
    requestId: request.id,
    ...extra,
  };
  return reply.status(status).type(PROBLEM_CONTENT_TYPE).send(problem);
}

/** Converts every error into RFC 9457 problem+json. Stack traces never reach clients. */
export const errorHandlerPlugin = fp((app: FastifyInstance) => {
  app.setNotFoundHandler((request, reply) => sendProblem(request, reply, 404, 'NOT_FOUND'));

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof DeferredError) {
      // Capacity is spent for now: tell the client when to come back.
      const seconds = Math.max(1, Math.ceil((error.retryAt.getTime() - Date.now()) / 1000));
      void reply.header('retry-after', String(seconds));
      return sendProblem(request, reply, ERROR_CODES.AI_UNAVAILABLE, 'AI_UNAVAILABLE', {
        detail: 'AI is busy right now; try again later',
      });
    }

    if (error instanceof AiQuotaExceededError) {
      // The daily allowance resets at this time (scenario S5).
      const seconds = Math.max(1, Math.ceil((error.resetsAt.getTime() - Date.now()) / 1000));
      void reply.header('retry-after', String(seconds));
    }

    if (error instanceof AppError) {
      return sendProblem(request, reply, error.status, error.code, {
        detail: error.message,
        ...(error.errors && { errors: error.errors }),
        ...(error instanceof VersionConflictError && { currentVersion: error.currentVersion }),
      });
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      const context = error.validationContext ?? 'request';
      const errors = error.validation.map((issue) => ({
        path: [context, ...issue.instancePath.split('/').filter(Boolean)].join('.'),
        message: issue.message ?? 'Invalid value',
      }));
      return sendProblem(request, reply, ERROR_CODES.VALIDATION_FAILED, 'VALIDATION_FAILED', {
        errors,
      });
    }

    const status = error.statusCode ?? 500;
    if (status >= 400 && status < 500) {
      return sendProblem(request, reply, status, STATUS_TO_CODE[status] ?? 'BAD_REQUEST', {
        detail: error.message,
      });
    }

    request.log.error({ err: error }, 'unhandled error');
    return sendProblem(request, reply, 500, 'INTERNAL');
  });
});
