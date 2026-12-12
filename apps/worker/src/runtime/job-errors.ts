import { ZodError } from 'zod';

/**
 * A job failure with a stable code, recorded in jobs_log and, when it is final, as the entry's
 * failure code. Messages must never include diary content.
 */
export class JobError extends Error {
  constructor(
    readonly code: string,
    message: string = code,
    readonly permanent = false,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'JobError';
  }
}

/** A failure retrying cannot fix (invalid media, missing input): the job fails at once. */
export class PermanentJobError extends JobError {
  constructor(code: string, message?: string, options?: ErrorOptions) {
    super(code, message, true, options);
    this.name = 'PermanentJobError';
  }
}

export function toJobError(error: unknown): JobError {
  if (error instanceof JobError) return error;
  if (error instanceof ZodError) {
    return new PermanentJobError('INVALID_PAYLOAD', 'Job data does not match its schema', {
      cause: error,
    });
  }
  return new JobError('INTERNAL', 'Unexpected error', false, { cause: error });
}
