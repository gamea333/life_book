import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests. Needs the dev datastores running (`pnpm infra:up && pnpm db:migrate`).
 * Starts an isolated API (:4100), a production build of the web app (:3100) and a worker with
 * fake AI providers (reusing a running dev worker, which shares the dev datastores).
 */
const WEB_URL = 'http://localhost:3100';
const API_URL = 'http://localhost:4100';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL: WEB_URL, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm --filter @lifebook/api e2e:server',
      url: `${API_URL}/healthz`,
      // Short-lived access tokens make every test exercise silent refresh.
      env: { ACCESS_TOKEN_TTL_SECONDS: '5', GUEST_DEMO: 'true', GUEST_MAX_ACCOUNTS: '10000' },
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
    {
      command:
        'pnpm --filter @lifebook/worker exec tsx --env-file-if-exists=../../.env src/main.ts',
      url: 'http://127.0.0.1:4001/queues',
      // Never spend real AI tokens in end-to-end tests.
      env: { AI_MODE: 'fake' },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'next build && next start --port 3100',
      url: `${WEB_URL}/healthz`,
      env: {
        NEXT_PUBLIC_API_URL: API_URL,
        NEXT_PUBLIC_DEV_UI: 'true',
        NEXT_PUBLIC_GUEST_DEMO: 'true',
        // The e2e API answers for Google.
        NEXT_PUBLIC_GOOGLE_CLIENT_ID: 'e2e-client',
      },
      reuseExistingServer: !process.env.CI,
      timeout: 240_000,
    },
  ],
});
