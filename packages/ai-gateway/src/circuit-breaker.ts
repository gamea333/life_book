import type { Clock } from './clock';

interface State {
  failures: number;
  /** Epoch ms until which the breaker is open; 0 when closed. */
  openUntil: number;
  probing: boolean;
}

export interface BreakerOptions {
  failureThreshold: number;
  cooldownMs: number;
}

/**
 * Per-provider circuit breaker, kept in process memory (each worker or API instance learns on its
 * own; a shared breaker would need a Redis round trip on every call). A provider rate limit opens
 * it at once; other failures open it after `failureThreshold` in a row. After the cooldown one
 * probe call is let through: success closes the breaker, failure re-opens it.
 */
export class CircuitBreakers {
  private readonly states = new Map<string, State>();

  constructor(
    private readonly options: BreakerOptions,
    private readonly clock: Clock,
  ) {}

  /** Epoch ms when `providerId` may be tried again, or null if it is available now. */
  blockedUntil(providerId: string): number | null {
    const state = this.states.get(providerId);
    if (!state || state.openUntil === 0) return null;
    const now = this.clock.now();
    if (now < state.openUntil) return state.openUntil;
    // Cooldown over: admit a single probe; everyone else keeps waiting for its verdict.
    if (state.probing) return now + 1_000;
    state.probing = true;
    return null;
  }

  isOpen(providerId: string): boolean {
    const state = this.states.get(providerId);
    return state !== undefined && state.openUntil !== 0;
  }

  success(providerId: string): void {
    this.states.delete(providerId);
  }

  failure(providerId: string, { immediate = false, retryAfterMs = 0 } = {}): void {
    const state = this.states.get(providerId) ?? { failures: 0, openUntil: 0, probing: false };
    state.failures += 1;
    if (immediate || state.probing || state.failures >= this.options.failureThreshold) {
      state.openUntil = this.clock.now() + Math.max(this.options.cooldownMs, retryAfterMs);
      state.probing = false;
    }
    this.states.set(providerId, state);
  }

  /** The call was not attempted after all (e.g. refused by the limiter): free a probe slot. */
  release(providerId: string): void {
    const state = this.states.get(providerId);
    if (state) state.probing = false;
  }
}
