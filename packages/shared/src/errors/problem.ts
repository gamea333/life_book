import { z } from 'zod';
import { ERROR_CODES, type ErrorCode } from './error-codes';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** RFC 9457 problem details body, extended with a stable `code` and `requestId`. */
export const problemSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  code: z.enum(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]),
  detail: z.string().optional(),
  requestId: z.string(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
  /** With VERSION_CONFLICT: the server's current version of the resource. */
  currentVersion: z.number().int().optional(),
});

export type Problem = z.infer<typeof problemSchema>;

/** Throw from anywhere in the API to produce a typed problem+json response. */
export class AppError extends Error {
  override readonly name = 'AppError';
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message?: string,
    /** Field-level details, e.g. for VALIDATION_FAILED raised by business rules. */
    readonly errors?: Problem['errors'],
  ) {
    super(message ?? code);
    this.status = ERROR_CODES[code];
  }
}

/** Optimistic-concurrency failure: the client's version is stale (docs/SPEC.md Section 12). */
export class VersionConflictError extends AppError {
  constructor(readonly currentVersion: number) {
    super('VERSION_CONFLICT', `Current version is ${String(currentVersion)}`);
  }
}
