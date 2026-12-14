import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  API_URL,
  apiToken,
  createDiaryViaApi,
  createVerifiedUser,
  grantAiConsent,
  signIn,
} from './fixtures';

/** The worker (fake AI providers) processes these entries; see playwright.config.ts. */
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
  permissions: ['microphone'],
});
test.setTimeout(120_000);

async function openTodaysPage(page: Page, diaryId: string) {
  await page.goto(`/diaries/${diaryId}`);
  await page.getByRole('link', { name: 'Today’s page' }).click();
  await expect(page).toHaveURL(/\/\d{4}-\d{2}-\d{2}$/);
}

async function recordVoiceNote(page: Page, seconds: number) {
  await page.getByRole('button', { name: 'Record voice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a voice or video entry' });
  await dialog.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(seconds * 1_000);
  await dialog.getByRole('button', { name: 'Stop' }).click();
  await dialog.getByRole('button', { name: 'Save voice note' }).click();
  await expect(dialog).toBeHidden();
}

const voiceNote = (page: Page) => page.getByRole('article').filter({ hasText: 'Voice note' });
const audioTime = (page: Page) =>
  page.evaluate(() => document.querySelector('audio')?.currentTime ?? -1);

test.describe('entry detail and live status', () => {
  test('follows processing live, then plays from a transcript line', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    await grantAiConsent(request, email);
    const diaryId = await createDiaryViaApi(request, email, 'Voice diary');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);
    // Survives only if the page is never reloaded.
    await page.evaluate(() => {
      (window as unknown as { sameDocument: boolean }).sameDocument = true;
    });

    await recordVoiceNote(page, 4);
    await expect(voiceNote(page)).toContainText('Ready', { timeout: 90_000 });
    expect(
      await page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument),
    ).toBe(true);

    // Open the entry; its id is in the address.
    await voiceNote(page).getByRole('button').click();
    const drawer = page.getByRole('dialog');
    await expect(drawer.getByRole('list', { name: 'Transcript' })).toBeVisible();
    const entryId = new URL(page.url()).searchParams.get('entry') ?? '';
    await page.keyboard.press('Escape');

    // Give the transcript three lines (the fake recogniser makes one).
    const token = await apiToken(request, email);
    const patched = await request.patch(`${API_URL}/v1/entries/${entryId}/transcript`, {
      headers: { authorization: `Bearer ${token}` },
      data: {
        segments: [
          { start: 0, end: 1, text: 'First words' },
          { start: 1, end: 2, text: 'Middle part' },
          { start: 2, end: 4, text: 'Last bit' },
        ],
      },
    });
    expect(patched.ok()).toBe(true);

    await voiceNote(page).getByRole('button').click();
    await drawer.getByRole('button', { name: 'Play from 0:02: Last bit' }).click();
    await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(2);
    await expect(drawer.getByRole('button', { name: /Last bit/ })).toHaveAttribute(
      'aria-current',
      'true',
    );

    // A link to a moment opens the entry there (as search results and Ask citations do).
    await page.goto(`${page.url().split('?')[0] ?? ''}?entry=${entryId}&t=1`);
    await expect(page.getByRole('dialog').getByRole('list', { name: 'Transcript' })).toBeVisible();
    await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(1);

    // Re-analysis shows the allowance and the entry goes through analysis again, live.
    await page.getByRole('dialog').getByRole('button', { name: 'Analyse again' }).click();
    await expect(page.getByText('Analysing again · 4 left today')).toBeVisible();
    await expect(page.getByText('4 of 5 left today')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(voiceNote(page)).toContainText('Ready', { timeout: 60_000 });
  });

  test('explains a recording that could not be processed', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    await grantAiConsent(request, email);
    const diaryId = await createDiaryViaApi(request, email, 'Voice diary');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);

    await page.getByRole('button', { name: 'Upload file' }).click();
    await page
      .getByRole('dialog')
      .getByLabel('Choose an audio or video file')
      .setInputFiles({ name: 'broken.wav', mimeType: 'audio/wav', buffer: randomBytes(64_000) });

    await expect(voiceNote(page)).toContainText('Failed', { timeout: 60_000 });
    await voiceNote(page).getByRole('button').click();
    await expect(page.getByRole('dialog').getByRole('alert')).toContainText(
      'couldn’t be read as audio or video',
    );
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Retry' })).toBeVisible();
  });
});
