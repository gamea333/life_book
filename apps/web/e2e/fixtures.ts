import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';

export const API_URL = 'http://localhost:4100';
const MAILPIT_URL = 'http://localhost:8025';
export const PASSWORD = 'violet-harbour-lantern-42';

export const uniqueEmail = () => `e2e-${randomUUID()}@example.com`;

interface MailpitSearch {
  messages: { ID: string; Subject: string }[];
}

/** The newest link in an email to `to` whose subject matches, from the dev Mailpit inbox. */
export async function emailLink(
  request: APIRequestContext,
  to: string,
  subject: RegExp,
): Promise<string> {
  let link: string | undefined;
  await expect
    .poll(
      async () => {
        const search = (await (
          await request.get(`${MAILPIT_URL}/api/v1/search`, { params: { query: `to:"${to}"` } })
        ).json()) as MailpitSearch;
        const message = search.messages.find((m) => subject.test(m.Subject));
        if (!message) return null;
        const { Text } = (await (
          await request.get(`${MAILPIT_URL}/api/v1/message/${message.ID}`)
        ).json()) as { Text: string };
        link = /https?:\/\/\S+token=[\w-]+/.exec(Text)?.[0];
        return link ?? null;
      },
      { timeout: 15_000 },
    )
    .not.toBeNull();
  return link as string;
}

/** Registers and verifies a user through the API, without the UI. */
export async function createVerifiedUser(request: APIRequestContext): Promise<string> {
  const email = uniqueEmail();
  const registered = await request.post(`${API_URL}/v1/auth/register`, {
    data: { email, password: PASSWORD, displayName: 'E2E User', timezone: 'Asia/Kolkata' },
  });
  expect(registered.status()).toBe(202);
  const token = new URL(await emailLink(request, email, /Verify/)).searchParams.get('token');
  const verified = await request.post(`${API_URL}/v1/auth/verify-email`, { data: { token } });
  expect(verified.status()).toBe(204);
  return email;
}

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Your diaries' })).toBeVisible();
}

/** An access token for calling the API directly, without the UI. */
export async function apiToken(request: APIRequestContext, email: string): Promise<string> {
  const login = await request.post(`${API_URL}/v1/auth/login`, {
    data: { email, password: PASSWORD, device: { name: 'setup', platform: 'web' } },
  });
  return ((await login.json()) as { accessToken: string }).accessToken;
}

/**
 * Turns on AI processing for a test user straight in the dev database (the consent setting gets
 * its endpoint and screen in phases 1.15 and 2.8). Development only.
 */
export function grantAiConsent(email: string): void {
  if (!/^e2e-[0-9a-f-]+@example\.com$/.test(email)) throw new Error(`Not a test user: ${email}`);
  execFileSync('docker', [
    'exec',
    'lifebook-postgres-1',
    'psql',
    '-U',
    'lifebook_owner',
    '-d',
    'lifebook',
    '-c',
    `UPDATE users SET ai_consent = true, ai_consent_at = now() WHERE email = '${email}'`,
  ]);
}

/** Creates a diary straight through the API and returns its id. */
export async function createDiaryViaApi(
  request: APIRequestContext,
  email: string,
  name: string,
): Promise<string> {
  const accessToken = await apiToken(request, email);
  const id = crypto.randomUUID();
  const created = await request.put(`${API_URL}/v1/diaries/${id}`, {
    headers: { authorization: `Bearer ${accessToken}` },
    data: { name },
  });
  if (!created.ok()) throw new Error(`Creating diary failed: ${String(created.status())}`);
  return id;
}
