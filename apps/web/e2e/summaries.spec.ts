import { expect, test, type Page } from '@playwright/test';
import { createDiaryViaApi, createVerifiedUser, grantAiConsent, signIn } from './fixtures';

/** The worker (fake AI providers) writes these summaries; see playwright.config.ts. */
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
  permissions: ['microphone'],
});
test.setTimeout(150_000);

async function recordVoiceNote(page: Page, seconds: number) {
  await page.getByRole('button', { name: 'Record voice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a voice or video entry' });
  await dialog.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(seconds * 1_000);
  await dialog.getByRole('button', { name: 'Stop' }).click();
  await dialog.getByRole('button', { name: 'Save voice note' }).click();
  await expect(dialog).toBeHidden();
}

const daySummary = (page: Page) => page.getByRole('region', { name: 'Summary of the day' });

test.describe('summaries', () => {
  test('summarises a day and its week, and marks the day out of date after an edit', async ({
    page,
    request,
  }) => {
    const email = await createVerifiedUser(request);
    await grantAiConsent(request, email);
    const diaryId = await createDiaryViaApi(request, email, 'Summary diary');
    await signIn(page, email);
    await page.goto(`/diaries/${diaryId}`);
    await page.getByRole('link', { name: 'Today’s page' }).click();
    await expect(page).toHaveURL(/\/\d{4}-\d{2}-\d{2}$/);
    const dayUrl = page.url();

    await recordVoiceNote(page, 3);
    await expect(page.getByRole('article').filter({ hasText: 'Voice note' })).toContainText(
      'Ready',
      { timeout: 90_000 },
    );

    // A day with one analysed entry is summarised from its insight; the live event shows it.
    await expect(daySummary(page)).toContainText('No summary yet');
    await daySummary(page).getByRole('button', { name: 'Summarise now' }).click();
    // Wait past both the placeholder and "Being written…" to the written summary.
    await expect(daySummary(page)).not.toContainText(/No summary yet|Being written/, {
      timeout: 30_000,
    });
    await expect(daySummary(page).getByRole('button', { name: 'Summarise now' })).toBeHidden();

    // The week is built from its daily summaries.
    await page.goto(`/diaries/${diaryId}`);
    await page.getByRole('link', { name: 'Weekly summaries' }).click();
    await expect(page.getByRole('heading', { name: 'Weekly summaries' })).toBeVisible();
    const thisWeek = page.getByRole('article').first();
    await expect(thisWeek).toContainText('This week is still going');
    await thisWeek.getByRole('button', { name: 'Summarise now' }).click();
    await expect(thisWeek).not.toContainText(/still going|Being written/, { timeout: 30_000 });
    await expect(thisWeek.getByRole('button', { name: 'Summarise now' })).toBeHidden();

    // Writing on the day makes its summary out of date (Done-when of phase 2.7).
    await page.goto(dayUrl);
    await expect(daySummary(page).getByRole('status')).toBeHidden();
    await page.getByRole('button', { name: 'Add entry' }).click();
    await page
      .getByRole('textbox', { name: / text$/ })
      .last()
      .click();
    await page.keyboard.type('An afternoon walk by the harbour.');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(daySummary(page).getByRole('status')).toContainText('Out of date');
    await page.reload();
    await expect(daySummary(page).getByRole('status')).toContainText('Out of date');
    await expect(daySummary(page).getByRole('button', { name: 'Rewrite now' })).toBeVisible();
  });
});
