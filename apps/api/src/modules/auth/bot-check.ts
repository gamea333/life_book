import type { Logger } from '@lifebook/observability';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TIMEOUT_MS = 5_000;

/** Whether the token shows that a person, not a script, filled in the form (AUTH-8). */
export type BotCheck = (token: string | undefined, ip: string) => Promise<boolean>;

export interface TurnstileOptions {
  secret: string;
  logger?: Logger;
  fetch?: typeof fetch;
}

/** Cloudflare Turnstile. Each token works once, for five minutes. */
export function createTurnstileCheck({
  secret,
  logger,
  fetch: send = fetch,
}: TurnstileOptions): BotCheck {
  return async (token, ip) => {
    if (!token) return false;
    try {
      const response = await send(VERIFY_URL, {
        method: 'POST',
        body: new URLSearchParams({ secret, response: token, remoteip: ip }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`Turnstile answered ${String(response.status)}`);
      const answer = (await response.json()) as { success: boolean };
      return answer.success;
    } catch (err) {
      // An outage at Cloudflare must not lock everyone out; the rate limits still apply.
      logger?.warn({ err }, 'bot check unavailable, request let through');
      return true;
    }
  };
}
