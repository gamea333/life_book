export interface ReadinessCheck {
  name: string;
  check: () => Promise<void>;
}

export interface ReadinessResult {
  ready: boolean;
  checks: Record<string, 'up' | 'down'>;
}

const CHECK_TIMEOUT_MS = 2_000;

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`timed out after ${ms}ms`));
    }, ms);
    promise.then(resolve, reject).finally(() => {
      clearTimeout(timer);
    });
  });
}

/** Runs all dependency checks in parallel; any failure or timeout marks the service not ready. */
export async function runReadinessChecks(checks: ReadinessCheck[]): Promise<ReadinessResult> {
  const outcomes = await Promise.allSettled(
    checks.map(({ check }) => withTimeout(check(), CHECK_TIMEOUT_MS)),
  );
  const results = Object.fromEntries(
    checks.map(
      ({ name }, i) => [name, outcomes[i]?.status === 'fulfilled' ? 'up' : 'down'] as const,
    ),
  );
  return { ready: Object.values(results).every((s) => s === 'up'), checks: results };
}
