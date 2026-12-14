import { expect, test, type Page } from '@playwright/test';
import { createDiaryViaApi, createVerifiedUser, signIn } from './fixtures';

/**
 * Chromium's fake microphone and camera (a beep and a test pattern) stand in for real devices.
 * Recording length defaults to a few seconds; E2E_RECORD_SECONDS=120 checks a long recording.
 */
test.use({
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
  permissions: ['microphone', 'camera'],
});

const RECORD_SECONDS = Number(process.env.E2E_RECORD_SECONDS ?? 3);
/** Once uploaded, the worker takes the entry through processing. */
const PROCESSING_OR_DONE = /Queued|Preparing media|Transcribing|Analyzing|Indexing|Ready/;

/** A silent 16-bit mono WAV of about `megabytes` MB. */
function silentWav(megabytes: number): Buffer {
  const dataBytes = Math.floor((megabytes * 1024 * 1024) / 2) * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(44_100, 24);
  header.writeUInt32LE(88_200, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataBytes, 40);
  return Buffer.concat([header, Buffer.alloc(dataBytes)]);
}

async function openTodaysPage(page: Page, diaryId: string) {
  await page.goto(`/diaries/${diaryId}`);
  await page.getByRole('link', { name: 'Today’s page' }).click();
  await expect(page).toHaveURL(/\/\d{4}-\d{2}-\d{2}$/);
}

const uploads = (page: Page) => page.getByRole('region', { name: 'Uploads' });

test.describe('recording and uploads', () => {
  test.setTimeout(60_000 + RECORD_SECONDS * 2_000);

  test('records a voice note with a pause, and uploads it', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Voice diary');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);

    await page.getByRole('button', { name: 'Record voice' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a voice or video entry' });
    await dialog.getByRole('button', { name: 'Start recording' }).click();
    const clock = dialog.getByRole('timer', { name: 'Recording length' });
    await expect(clock).toContainText('0:01');
    await dialog.getByRole('button', { name: 'Pause' }).click();
    await expect(dialog.getByText('Paused', { exact: true })).toBeVisible();
    const pausedAt = await clock.textContent();
    await page.waitForTimeout(1_500);
    await expect(clock).toHaveText(pausedAt ?? '');
    await dialog.getByRole('button', { name: 'Resume' }).click();
    await page.waitForTimeout(RECORD_SECONDS * 1_000);
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await expect(dialog.getByLabel('Recorded voice note')).toBeVisible();
    await dialog.getByRole('button', { name: 'Save voice note' }).click();
    await expect(dialog).toBeHidden();

    await expect(uploads(page).getByText('Uploaded')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('article').filter({ hasText: 'Voice note' })).toContainText(
      PROCESSING_OR_DONE,
    );
  });

  test('records a video with a live preview, and uploads it', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Video diary');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);

    await page.getByRole('button', { name: 'Record video' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a voice or video entry' });
    await dialog.getByRole('button', { name: 'Turn on camera' }).click();
    await expect(dialog.getByLabel('Camera preview')).toBeVisible();
    await dialog.getByRole('button', { name: 'Start recording' }).click();
    await page.waitForTimeout(RECORD_SECONDS * 1_000);
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await dialog.getByRole('button', { name: 'Save video' }).click();

    await expect(uploads(page).getByText('Uploaded')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('article').filter({ hasText: 'Video' })).toContainText(
      PROCESSING_OR_DONE,
    );
  });

  /** Picks a silent WAV of `megabytes` MB with storage slowed down, and waits for it to start. */
  async function startSlowUpload(page: Page, name: string, megabytes: number) {
    await page.route('http://localhost:8333/**', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    });
    await page.getByRole('button', { name: 'Upload file' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a voice or video entry' });
    await dialog.getByLabel('Choose an audio or video file').setInputFiles({
      name,
      mimeType: 'audio/wav',
      buffer: silentWav(megabytes),
    });
    await expect(dialog).toBeHidden();
    await expect(
      uploads(page).getByRole('progressbar', { name: `Upload of ${name}` }),
    ).toHaveAttribute('aria-valuetext', /Uploading/);
  }

  test('pauses an upload while offline and resumes it', async ({ page, context, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Uploads');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);
    await startSlowUpload(page, 'long-walk.wav', 20);

    await context.setOffline(true);
    await expect(uploads(page).getByText(/Offline, paused/)).toBeVisible();
    await context.setOffline(false);
    await expect(uploads(page).getByText('Uploaded')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('article').filter({ hasText: 'Voice note' })).toContainText(
      PROCESSING_OR_DONE,
    );
  });

  test('carries on with an upload after a reload', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Uploads');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);
    await startSlowUpload(page, 'evening.wav', 20);

    // The file waits in IndexedDB, so the upload picks up where the server left off.
    await page.reload();
    await expect(uploads(page).getByText('Uploaded')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('article').filter({ hasText: 'Voice note' })).toContainText(
      PROCESSING_OR_DONE,
    );
  });

  test('explains a file that cannot be used', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Uploads');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);

    await page.getByRole('button', { name: 'Upload file' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a voice or video entry' });
    await dialog.getByLabel('Choose an audio or video file').setInputFiles({
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    });
    await expect(dialog.getByRole('alert')).toContainText('Choose an audio file');
  });
});
