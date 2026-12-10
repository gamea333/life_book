import type { MeResponse } from '@lifebook/shared';

export type Session =
  { status: 'loading' } | { status: 'anonymous' } | { status: 'authenticated'; user: MeResponse };

type Listener = () => void;

/** Tiny external store for the signed-in user, readable with useSyncExternalStore. */
function createSessionStore() {
  let session: Session = { status: 'loading' };
  const listeners = new Set<Listener>();
  const set = (next: Session) => {
    session = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => session,
    subscribe: (listener: Listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    signedIn: (user: MeResponse) => {
      set({ status: 'authenticated', user });
    },
    signedOut: () => {
      set({ status: 'anonymous' });
    },
  };
}

export const sessionStore = createSessionStore();
