import { createApiClient } from '@lifebook/api-client';
import { sessionStore } from '@/modules/auth/session-store';

/** The app's single API client. The access token lives only in memory; refresh uses an httpOnly cookie. */
export const api = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000',
  client: 'web/0.1.0',
  onSessionExpired: () => {
    sessionStore.signedOut();
  },
});
