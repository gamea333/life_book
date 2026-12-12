import { AppError } from '@lifebook/shared';

/**
 * No provider can take the call right now (budget spent, rate limited, breaker open). Not a
 * failure: processors reschedule the job for `retryAt`; the API turns it into a 503 + Retry-After.
 */
export class DeferredError extends Error {
  override readonly name = 'DeferredError';
  constructor(
    readonly retryAt: Date,
    readonly reason: string,
  ) {
    super(`AI call deferred until ${retryAt.toISOString()}: ${reason}`);
  }
}

export type ProviderFailure = 'rate_limited' | 'unavailable' | 'rejected';

/** A provider call failed. `rate_limited` and `unavailable` fall back; `rejected` is the caller's bug. */
export class ProviderError extends Error {
  override readonly name = 'ProviderError';
  constructor(
    readonly kind: ProviderFailure,
    message: string,
    readonly retryAfterMs?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** The user's daily allowance for an action is spent. */
export class AiQuotaExceededError extends AppError {
  constructor(
    readonly action: string,
    readonly resetsAt: Date,
  ) {
    super('AI_QUOTA_EXCEEDED', `Daily limit for ${action} reached`);
  }
}

/** The user (or diary) has not allowed cloud AI and no local provider can serve the call. */
export class AiConsentRequiredError extends AppError {
  constructor() {
    super('AI_CONSENT_REQUIRED', 'AI features are off for this account or diary');
  }
}

export class AiUnavailableError extends AppError {
  constructor(message = 'No AI provider is available') {
    super('AI_UNAVAILABLE', message);
  }
}

/** The model's answer was not valid JSON for the prompt's schema, even after one repair. */
export class AiOutputInvalidError extends AppError {
  constructor(readonly promptId: string) {
    super('AI_OUTPUT_INVALID', `Model output for ${promptId} did not match the expected schema`);
  }
}
