import { isApiError } from '@lifebook/api-client';

/** A sentence for the user, for any error from an auth request. */
export function authErrorMessage(error: unknown): string {
  if (!isApiError(error)) return 'Could not reach Lifebook. Check your connection and try again.';
  switch (error.code) {
    case 'AUTH_INVALID_CREDENTIALS':
      return 'Email or password is incorrect.';
    case 'AUTH_TOKEN_INVALID':
      return 'This link is invalid or has expired. Request a new one.';
    case 'BOT_CHECK_FAILED':
      return 'We couldn’t confirm that you’re a person. Turn off ad blockers for this page and try again.';
    case 'RATE_LIMITED':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'VALIDATION_FAILED':
      return 'Please check the highlighted fields.';
    default:
      return 'Something went wrong. Please try again.';
  }
}
