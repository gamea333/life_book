import { ProviderError } from '../errors';

export type FetchLike = typeof fetch;

/** Reads `Retry-After` (seconds) as milliseconds. */
function retryAfterMs(response: Response): number | undefined {
  const header = response.headers.get('retry-after');
  const seconds = header === null ? NaN : Number(header);
  return Number.isFinite(seconds) ? Math.round(seconds * 1000) : undefined;
}

/**
 * Sends one request and maps failures to ProviderError: 429 → rate_limited, 5xx / network /
 * timeout → unavailable, other 4xx → rejected. Response bodies are never put in error messages
 * (they can echo the prompt).
 */
export async function callProvider(
  fetchFn: FetchLike,
  name: string,
  url: string,
  init: RequestInit,
  timeoutMs = 120_000,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (cause) {
    throw new ProviderError('unavailable', `${name} is unreachable`, undefined, { cause });
  }
  if (response.status === 429) {
    throw new ProviderError('rate_limited', `${name} rate limited`, retryAfterMs(response));
  }
  if (response.status >= 500 || response.status === 408) {
    throw new ProviderError('unavailable', `${name} returned ${String(response.status)}`);
  }
  if (response.status === 401 || response.status === 403) {
    // A bad key is an operator problem, not the caller's: treat the provider as down.
    throw new ProviderError('unavailable', `${name} rejected our credentials`);
  }
  if (!response.ok) {
    throw new ProviderError(
      'rejected',
      `${name} rejected the request (${String(response.status)})`,
    );
  }
  try {
    return await response.json();
  } catch (cause) {
    throw new ProviderError('unavailable', `${name} sent an unreadable response`, undefined, {
      cause,
    });
  }
}
