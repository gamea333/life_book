import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createDiaryViaApi, createVerifiedUser, signIn } from './fixtures';

/** A device far from India: dates and times must still be Indian (ENT-13). */
test.use({
  timezoneId: 'America/Los_Angeles',
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  },
  permissions: ['microphone'],
});

const indianDate = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const toast = (page: Page) => page.getByText(/^Saved to My diary at /);

/** A real PNG drawn by the browser, larger than what is stored. */
async function pngPhoto(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 1500;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('no canvas');
    context.fillStyle = 'teal';
    context.fillRect(0, 0, 3000, 1500);
    return canvas.toDataURL('image/png').split(',')[1] ?? '';
  });
  return Buffer.from(base64, 'base64');
}

test.describe('quick capture', () => {
  test('writes, records and adds a photo to today from the home page', async ({
    page,
    request,
  }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'My diary');
    await createDiaryViaApi(request, email, 'Gym');
    await signIn(page, email);
    await expect(page.getByLabel('Save to').locator('option:checked')).toHaveText('My diary');

    await page.getByRole('button', { name: 'Write', exact: true }).click();
    // Ready to type without another tap.
    await expect(page.getByRole('textbox', { name: 'New entry text' })).toBeFocused();
    await page.keyboard.type('Tea on the balcony.');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    const axe = async () => {
      // Colours count once buttons and messages have finished fading in.
      await page.evaluate(() =>
        Promise.allSettled(document.getAnimations().map((animation) => animation.finished)),
      );
      return new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    };
    expect(
      (await axe()).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html}`)),
    ).toEqual([]);
    await page.getByRole('button', { name: 'Done' }).click();

    // One tap starts recording.
    await page.getByRole('button', { name: 'Voice note' }).click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.getByRole('button', { name: 'Save voice note' }).click();
    await expect(toast(page)).toHaveCount(1);

    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Photo', exact: true }).click();
    await (
      await chooser
    ).setFiles({ name: 'ghat.png', mimeType: 'image/png', buffer: await pngPhoto(page) });
    await expect(page.getByRole('img', { name: 'Your photo' })).toBeVisible();
    await page.getByLabel('Caption').fill('Sunset at the ghat');
    expect(
      (await axe()).violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html}`)),
    ).toEqual([]);
    await page.getByRole('button', { name: 'Save photo' }).click();
    await expect(toast(page)).toHaveCount(2);

    await page.getByRole('link', { name: 'Open today' }).click();
    await expect(page).toHaveURL(new RegExp(`/diaries/${diaryId}/${indianDate()}$`));
    await expect(page.getByText('Tea on the balcony.')).toBeVisible();
    await expect(page.getByRole('button', { name: /Voice note$/ })).toBeVisible();
    const photo = page.getByRole('img', { name: 'Sunset at the ghat' });
    await expect(photo).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(() => photo.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]))
      .toEqual([2048, 1024]);

    // The caption can be edited in place.
    const caption = page.getByRole('textbox', { name: /^Caption at .* text$/ });
    await caption.click();
    await page.keyboard.press('ControlOrMeta+End');
    await page.keyboard.type(' with Asha');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('img', { name: 'Sunset at the ghat with Asha' })).toBeVisible();
  });

  test('explains a picture it cannot read', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    await createDiaryViaApi(request, email, 'My diary');
    await signIn(page, email);
    await page
      .getByLabel('Choose a photo')
      .setInputFiles({ name: 'x.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('nope') });
    await expect(page.getByText('This picture couldn’t be read.')).toBeVisible();
  });
});
