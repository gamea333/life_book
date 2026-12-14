import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import {
  API_URL,
  apiToken,
  createDiaryViaApi,
  createVerifiedUser,
  PASSWORD,
  signIn,
} from './fixtures';

test.setTimeout(120_000);

const PASSPHRASE = 'quiet lantern under harbour stairs';
const SECRET = 'The letter is hidden behind the blue tile';

test.describe('settings and privacy', () => {
  test('a locked diary never sends its text unencrypted', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Private notes');
    await signIn(page, email);

    // Lock the empty diary with a passphrase.
    await page.goto(`/diaries/${diaryId}`);
    await page.getByRole('button', { name: 'Lock diary' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Passphrase', { exact: true }).fill(PASSPHRASE);
    await dialog.getByLabel('Repeat passphrase').fill(PASSPHRASE);
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Lock diary' }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(page.getByText('Locked', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Lock diary' })).toBeHidden();

    // Everything the browser sends from here on, as the Network tab would show it.
    const sent: string[] = [];
    page.on('request', (req) => {
      sent.push(`${req.method()} ${req.url()} ${req.postData() ?? ''}`);
    });

    // Navigate inside the app: a full page load would forget the key, by design.
    await page.getByRole('link', { name: 'Today’s page' }).click();
    await expect(page).toHaveURL(/\/\d{4}-\d{2}-\d{2}$/);
    await expect(page.getByRole('button', { name: 'Record voice' })).toBeHidden();
    await page
      .getByRole('textbox', { name: / text$/ })
      .first()
      .click();
    await page.keyboard.type(SECRET);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible({ timeout: 20_000 });

    const saves = sent.filter((line) => /PUT .*\/v1\/entries\/[\w-]+\/locked /.test(line));
    expect(saves.length).toBeGreaterThan(0);
    for (const line of sent) {
      expect(line).not.toContain(SECRET);
      expect(line).not.toContain('blue tile');
    }

    // The server holds only ciphertext.
    const token = await apiToken(request, email);
    const today = new URL(page.url()).pathname.split('/').at(-1) ?? '';
    const day = await request.get(`${API_URL}/v1/diaries/${diaryId}/pages/${today}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const { entries } = (await day.json()) as {
      entries: { status: string; content: unknown; lockedContent: string | null }[];
    };
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ status: 'LOCKED', content: null });
    expect(entries[0]?.lockedContent).toBeTruthy();
    expect(JSON.stringify(entries)).not.toContain('blue tile');

    // After a reload the key is gone: the page asks for the passphrase.
    await page.reload();
    const unlock = page.getByRole('form', { name: 'Unlock diary' });
    await expect(unlock).toBeVisible();
    await unlock.getByLabel('Passphrase').fill('not the passphrase');
    await unlock.getByRole('button', { name: 'Unlock' }).click();
    await expect(unlock.getByRole('alert')).toContainText('doesn’t open this diary', {
      timeout: 20_000,
    });
    await unlock.getByLabel('Passphrase').fill(PASSPHRASE);
    await unlock.getByRole('button', { name: 'Unlock' }).click();
    await expect(page.getByRole('textbox', { name: / text$/ }).first()).toContainText(SECRET, {
      timeout: 20_000,
    });

    // "Lock now" forgets the key again.
    await page.getByRole('button', { name: 'Lock now' }).click();
    await expect(page.getByRole('form', { name: 'Unlock diary' })).toBeVisible();
  });

  test('exports everything and downloads the ZIP', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Travel');
    const token = await apiToken(request, email);
    const written = await request.put(`${API_URL}/v1/entries/${crypto.randomUUID()}`, {
      headers: { authorization: `Bearer ${token}` },
      data: {
        diaryId,
        type: 'text',
        entryDate: '2026-12-01',
        recordedAt: '2026-12-01T08:00:00Z',
        tzOffsetMinutes: 0,
        content: {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Ferry to the island.' }] },
          ],
        },
      },
    });
    expect(written.ok()).toBe(true);
    await signIn(page, email);

    await page.goto('/settings');
    await page.getByRole('button', { name: 'Export my data' }).click();
    // Built by the worker; the live event (or the fallback poll) shows the result.
    const download = page.getByRole('button', { name: 'Download export' });
    await expect(download).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('status').filter({ hasText: 'Ready' })).toBeVisible();

    const [file] = await Promise.all([page.waitForEvent('download'), download.click()]);
    expect(file.suggestedFilename()).toMatch(/^lifebook-export-\d{4}-\d{2}-\d{2}\.zip$/);
    const bytes = await readFile(await file.path());
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    // File names sit uncompressed in the ZIP directory.
    expect(bytes.includes('lifebook.json')).toBe(true);
    expect(bytes.includes('days/01-Travel/2026-12-01.md')).toBe(true);
  });

  test('turns AI on for the account and each diary', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    await createDiaryViaApi(request, email, 'Gym');
    await signIn(page, email);
    await page.goto('/settings');

    const consent = page.getByRole('switch', { name: 'Use AI for my diaries' });
    await expect(consent).not.toBeChecked();
    await expect(page.getByText('Groq', { exact: true })).toBeVisible();
    await consent.click();
    await expect(consent).toBeChecked();
    await expect(page.getByRole('switch', { name: 'Gym' })).toBeChecked();

    await page.reload();
    await expect(page.getByRole('switch', { name: 'Use AI for my diaries' })).toBeChecked();
    const token = await apiToken(request, email);
    const settings = await request.get(`${API_URL}/v1/settings`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(((await settings.json()) as { aiConsent: boolean }).aiConsent).toBe(true);
  });

  test('deletes the account after the password is confirmed', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    await signIn(page, email);
    await page.goto('/settings');

    await page.getByRole('button', { name: 'Delete my account' }).click();
    const dialog = page.getByRole('alertdialog');
    await dialog.getByLabel('Password').fill('not-my-password-at-all');
    await dialog.getByRole('button', { name: 'Delete everything' }).click();
    await expect(dialog.getByRole('alert')).toContainText('password isn’t right');
    await dialog.getByLabel('Password').fill(PASSWORD);
    await dialog.getByRole('button', { name: 'Delete everything' }).click();
    await expect(page).toHaveURL(/\/login(\?|$)/, { timeout: 20_000 });

    const login = await request.post(`${API_URL}/v1/auth/login`, {
      data: { email, password: PASSWORD, device: { name: 'check', platform: 'web' } },
    });
    expect(login.status()).toBe(401);
  });
});
