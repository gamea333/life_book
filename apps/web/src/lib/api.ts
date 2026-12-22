import { createApiClient } from '@lifebook/api-client';
import { sessionStore } from '@/modules/auth/session-store';
import { API_URL } from './api-url';

/**
 * The app's single API client. The access token lives only in memory; refresh uses an httpOnly
 * cookie. Sign-in requests go through this website (`app/v1/auth`), so browsers treat that cookie
 * as first-party even where the API is on another domain (ADR 0022).
 */
export const api = createApiClient({
  baseUrl: API_URL,
  ...(typeof window !== 'undefined' && { authBaseUrl: window.location.origin }),
  client: 'web/0.1.0',
  onSessionExpired: () => {
    sessionStore.signedOut();
  },
});
