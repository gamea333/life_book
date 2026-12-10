import type { ErrorCode, Problem } from '@lifebook/shared';

/** A non-2xx API response, carrying the RFC 9457 problem body when the server sent one. */
export class ApiError extends Error {
  override readonly name = 'ApiError';

  constructor(
    readonly status: number,
    readonly problem: Problem | null,
  ) {
    super(problem?.detail ?? problem?.code ?? `HTTP ${String(status)}`);
  }

  get code(): ErrorCode | null {
    return this.problem?.code ?? null;
  }

  /** Field errors keyed by field name (the last path segment), for form display. */
  fieldErrors(): Record<string, string> {
    const fields: Record<string, string> = {};
    for (const { path, message } of this.problem?.errors ?? []) {
      const field = path.split('.').at(-1);
      if (field && !(field in fields)) fields[field] = message;
    }
    return fields;
  }
}

export const isApiError = (error: unknown, code?: ErrorCode): error is ApiError =>
  error instanceof ApiError && (code === undefined || error.code === code);
