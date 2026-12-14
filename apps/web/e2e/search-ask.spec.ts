import { expect, test, type Page } from '@playwright/test';
import {
  API_URL,
  apiToken,
  createDiaryViaApi,
  createVerifiedUser,
  grantAiConsent,
  signIn,
} from './fixtures';

/** The worker (fake AI providers) processes and indexes these entries; see playwright.config.ts. */
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
  permissions: ['microphone'],
});
test.setTimeout(240_000);

const voiceNote = (page: Page) => page.getByRole('article').filter({ hasText: 'Voice note' });
const audioTime = (page: Page) =>
  page.evaluate(() => document.querySelector('audio')?.currentTime ?? -1);

/**
 * A voice note whose transcript says, two seconds in, that we met investors at the harbour café.
 * The first line is long enough to fill a search chunk of its own, so the match starts at 0:02.
 */
async function harbourVoiceNote(
  page: Page,
  email: string,
  request: Parameters<typeof apiToken>[0],
) {
  await page.getByRole('button', { name: 'Record voice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a voice or video entry' });
  await dialog.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(6_000);
  await dialog.getByRole('button', { name: 'Stop' }).click();
  await dialog.getByRole('button', { name: 'Save voice note' }).click();
  await expect(voiceNote(page)).toContainText('Ready', { timeout: 90_000 });

  await voiceNote(page).getByRole('button').click();
  await expect(page.getByRole('dialog', { name: 'Voice note' })).toBeVisible();
  const entryId = new URL(page.url()).searchParams.get('entry') ?? '';
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();

  const headers = { authorization: `Bearer ${await apiToken(request, email)}` };
  // One sentence with no breaks: too long to carry into the next chunk as overlap.
  const filler = 'the morning was quiet and grey outside the window '.repeat(23).trim();
  const patched = await request.patch(`${API_URL}/v1/entries/${entryId}/transcript`, {
    headers,
    data: {
      segments: [
        { start: 0, end: 2, text: filler },
        {
          start: 2,
          end: 5,
          text: 'We met the investors at the harbour cafe to talk about funding.',
        },
      ],
    },
  });
  expect(patched.ok()).toBe(true);
  // Analysing again re-indexes the corrected transcript for search and Ask.
  const reanalyzed = await request.post(`${API_URL}/v1/entries/${entryId}/reanalyze`, { headers });
  expect(reanalyzed.status()).toBe(202);
  // Ready to find once the transcript's second line is indexed on its own, at 0:02.
  await expect
    .poll(
      async () => {
        // Tokens last 5 s in the e2e API: take a fresh one each time.
        const found = await request.get(`${API_URL}/v1/search`, {
          headers: { authorization: `Bearer ${await apiToken(request, email)}` },
          params: { q: 'harbour' },
        });
        const body = (await found.json()) as { results?: { startSec: number | null }[] };
        return body.results?.[0]?.startSec ?? null;
      },
      { timeout: 60_000 },
    )
    .toBe(2);
  return entryId;
}

test('search and Ask lead to the exact entry and moment', async ({ page, request }) => {
  const email = await createVerifiedUser(request);
  await grantAiConsent(request, email);
  const diaryId = await createDiaryViaApi(request, email, 'Startup diary');
  await signIn(page, email);
  await page.goto(`/diaries/${diaryId}`);
  await page.getByRole('link', { name: 'Today’s page' }).click();
  const entryId = await harbourVoiceNote(page, email, request);
  const dayUrl = page.url().split('?')[0] ?? '';

  // Search (Ctrl+K): the match is highlighted, and opens the entry two seconds in.
  await page.goto(`/diaries/${diaryId}`);
  // Rendered by the client once diaries load, so the shortcut is listening by then.
  await expect(page.getByRole('link', { name: 'Today’s page' })).toBeVisible();
  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog');
  await search.getByRole('textbox', { name: 'Search' }).fill('harbour');
  const result = search.getByRole('list', { name: 'Search results' }).getByRole('link').first();
  await expect(result).toContainText('In the transcript at 0:02');
  await expect(result.locator('mark')).toHaveText('harbour');
  await result.click();
  await expect(page).toHaveURL(`${dayUrl}?entry=${entryId}&t=2`);
  await expect(page.getByRole('dialog').getByRole('list', { name: 'Transcript' })).toBeVisible();
  await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Escape');

  // Ask: the answer cites the entry; its chip opens the same moment.
  await page.goto(`/diaries/${diaryId}`);
  await page.getByRole('button', { name: 'Ask your diaries' }).click();
  const ask = page.getByRole('dialog', { name: 'Ask your diaries' });
  await expect(ask.getByText(/\d+ of \d+ questions left today/)).toBeVisible();
  await ask
    .getByRole('textbox', { name: 'Your question' })
    .fill('When did we meet the investors at the harbour cafe?');
  await ask.getByRole('button', { name: 'Ask', exact: true }).click();
  const chip = ask.getByRole('link', { name: /^Source 1: Startup diary/ });
  await expect(chip).toBeVisible({ timeout: 30_000 });
  await chip.click();
  await expect(page).toHaveURL(`${dayUrl}?entry=${entryId}&t=2`);
  await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(2);
  await page.keyboard.press('Escape');

  // Nothing in the diaries about it: no answer is made up.
  await page.getByRole('button', { name: 'Ask your diaries' }).click();
  await ask.getByRole('textbox', { name: 'Your question' }).fill('What is the capital of France?');
  await ask.getByRole('textbox', { name: 'Your question' }).press('Enter');
  await expect(ask.getByText(/couldn.t find/i).last()).toBeVisible({ timeout: 30_000 });
});
