'use client';

import type { GoogleSignInRequest, GuestRequest, LoginRequest } from '@lifebook/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from '@/lib/api';
import { clearDrafts } from '../editor/entry-drafts';
import { lockedKeys } from '../locked/locked-keys';
import { uploadManager } from '../uploads/upload-manager';
import { clearStoredUploads } from '../uploads/upload-store';
import { waitForServer } from '../wake/wait-for-server';
import { deviceName } from './device-name';
import { sessionStore, type Session } from './session-store';
import { APP_TIMEZONE } from '../pages/local-dates';

let restoring: Promise<void> | null = null;
const LOADING: Session = { status: 'loading' };

/**
 * Non-secret hint that this browser has signed in, so anonymous visitors do not fire a refresh
 * request that can only fail. The session itself is the httpOnly refresh cookie.
 */
const SESSION_HINT = 'lifebook:signed-in';

/** Restores the session from the refresh cookie once per page load (silent sign-in). */
function restoreOnce(): Promise<void> {
  restoring ??= (async () => {
    if (localStorage.getItem(SESSION_HINT) === null) {
      sessionStore.signedOut();
      return;
    }
    try {
      if (await waitForServer()) {
        if (await api.auth.restore()) {
          sessionStore.signedIn(await api.me.get());
          return;
        }
        localStorage.removeItem(SESSION_HINT);
      }
    } catch {
      // The server could not say whether the session still exists: keep the hint, so that
      // reloading the page tries again.
    }
    sessionStore.signedOut();
  })();
  return restoring;
}

export function useSession() {
  const session = useSyncExternalStore(sessionStore.subscribe, sessionStore.get, () => LOADING);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (session.status === 'loading') void restoreOnce();
  }, [session.status]);

  const login = useCallback(async (credentials: Omit<LoginRequest, 'device'>) => {
    const { user } = await api.auth.login({
      ...credentials,
      device: { name: deviceName(navigator.userAgent), platform: 'web' },
    });
    localStorage.setItem(SESSION_HINT, '1');
    sessionStore.signedIn(user);
    return user;
  }, []);

  /** AUTH-2: with the code Google returned; creates the account the first time. */
  const signInWithGoogle = useCallback(
    async (answer: Pick<GoogleSignInRequest, 'code' | 'codeVerifier'>) => {
      const { user } = await api.auth.google({
        ...answer,
        timezone: APP_TIMEZONE,
        device: { name: deviceName(navigator.userAgent), platform: 'web' },
      });
      localStorage.setItem(SESSION_HINT, '1');
      sessionStore.signedIn(user);
    },
    [],
  );

  /** Starts a guest demo (DEMO-1): a new, empty account without email or password. */
  const startGuest = useCallback(
    async (choice: Pick<GuestRequest, 'aiConsent' | 'turnstileToken'>) => {
      const { user } = await api.auth.startGuest({
        ...choice,
        timezone: APP_TIMEZONE,
        device: { name: deviceName(navigator.userAgent), platform: 'web' },
      });
      localStorage.setItem(SESSION_HINT, '1');
      sessionStore.signedIn(user);
    },
    [],
  );

  /** Drops everything of the signed-in user from this browser, without calling the server. */
  const forgetLocally = useCallback(() => {
    // Nothing from the previous user may survive in memory.
    queryClient.clear();
    localStorage.removeItem(SESSION_HINT);
    // Unsaved drafts are plaintext on this device: a shared computer must not keep them.
    void clearDrafts();
    // Recordings not yet uploaded are dropped with the session, for the same reason.
    uploadManager.stopAll();
    void clearStoredUploads();
    // Keys of unlocked diaries live only in memory; drop them too.
    lockedKeys.forget();
    sessionStore.signedOut();
  }, [queryClient]);

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } finally {
      forgetLocally();
    }
  }, [forgetLocally]);

  const refreshUser = useCallback(async () => {
    sessionStore.signedIn(await api.me.get());
  }, []);

  return { session, login, signInWithGoogle, startGuest, logout, forgetLocally, refreshUser };
}
