import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const demo = (page: Page) => page.getByRole('region', { name: 'Demo' });

async function startDemo(page: Page, button: string) {
  await page.goto('/login');
  await page.getByRole('link', { name: 'try it free' }).click();
  await expect(page).toHaveURL(/\/try$/);
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('heading', { name: 'Your diaries' })).toBeVisible();
  await expect(demo(page)).toContainText('Everything in it is deleted on');
}

test.describe('guest demo', () => {
  test('explains itself accessibly', async ({ page }) => {
    await page.goto('/try');
    await expect(page.getByText('It is deleted after 24 hours')).toBeVisible();
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(axe.violations).toEqual([]);
  });

  test('starts without signing up, writes, survives a reload, and ends', async ({ page }) => {
    await startDemo(page, 'Agree and start with AI');
    await page
      .getByRole('main')
      .getByRole('link', { name: /My diary/ })
      .click();
    await page.getByRole('link', { name: 'Today’s page' }).click();
    const editor = page.getByRole('textbox', { name: / text$/ }).first();
    await editor.click();
    await page.keyboard.type('Trying this out.');
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await page.reload();
    await expect(editor).toContainText('Trying this out.');

    // Guests get one-minute recordings.
    await page.getByRole('button', { name: 'Record voice' }).click();
    await page.getByRole('tab', { name: 'Upload file' }).click();
    await expect(page.getByText(/Audio up to 1 minute and 100 MB/)).toBeVisible();
    await page.keyboard.press('Escape');

    await demo(page).getByRole('button', { name: 'End demo' }).click();
    await page.getByRole('button', { name: 'End and delete everything' }).click();
    await expect(page).toHaveURL(/\/try\?ended=1$/);
    await expect(page.getByText('Your demo has ended.')).toBeVisible();
    await page.goto('/diaries');
    await expect(page).toHaveURL(/\/login\?next=%2Fdiaries$/);
  });

  test('adds sample entries that can be read and searched', async ({ page }) => {
    await startDemo(page, 'Start without AI');
    await demo(page).getByRole('button', { name: 'Add sample entries' }).click();
    await expect(page.getByRole('heading', { name: 'Sample: building an app' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Pages' }).getByRole('link')).not.toHaveCount(0);
    const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(axe.violations).toEqual([]);
  });
});
