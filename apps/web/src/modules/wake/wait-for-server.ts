import { API_URL } from '@/lib/api-url';

const ATTEMPT_TIMEOUT_MS = 20_000;
const PAUSE_MS = 2_000;
const GIVE_UP_AFTER_MS = 3 * 60_000;

async function answers(): Promise<boolean> {
  try {
    const response = await fetch(new URL('/healthz', API_URL), {
      cache: 'no-store',
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function poll(): Promise<boolean> {
  const giveUpAt = Date.now() + GIVE_UP_AFTER_MS;
  while (!(await answers())) {
    if (Date.now() >= giveUpAt) return false;
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  return true;
}

let waiting: Promise<boolean> | null = null;

/**
 * Resolves to true once the API answers. A free server sleeps when unused, and asking is what
 * wakes it, which takes about a minute. False after three minutes without an answer.
 */
export function waitForServer(): Promise<boolean> {
  waiting ??= poll().finally(() => {
    waiting = null;
  });
  return waiting;
}
