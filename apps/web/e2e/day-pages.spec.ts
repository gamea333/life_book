import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createDiaryViaApi, createVerifiedUser, signIn } from './fixtures';

const editor = (page: Page) => page.getByRole('textbox', { name: / text$/ }).first();
const saved = (page: Page) => page.getByText('Saved', { exact: true });

async function openTodaysPage(page: Page, diaryId: string) {
  await page.goto(`/diaries/${diaryId}`);
  await page.getByRole('link', { name: 'Today’s page' }).click();
  await expect(page).toHaveURL(/\/\d{4}-\d{2}-\d{2}$/);
}

test.describe('day pages', () => {
  test('writes an entry that persists, and flips between days', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Notebook');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);
    const todayUrl = page.url();
    const heading = await page.getByRole('heading', { level: 1 }).textContent();

    await editor(page).click();
    await page.keyboard.type('Walked along the river at dawn.');
    await page.getByRole('button', { name: 'Bold' }).click();
    await page.keyboard.type(' Cold but bright.');
    await expect(saved(page)).toBeVisible();

    await page.reload();
    await expect(editor(page)).toContainText('Walked along the river at dawn. Cold but bright.');
    await expect(editor(page).locator('strong')).toHaveText('Cold but bright.');

    // Flip back a day and return with the browser's back button.
    await page.getByRole('button', { name: 'Previous day' }).click();
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(heading ?? '');
    await expect(page.getByText('Walked along the river')).toBeHidden();
    await page.goBack();
    await expect(page).toHaveURL(todayUrl);
    await expect(editor(page)).toContainText('Walked along the river at dawn.');

    // The calendar marks the day.
    await page.goto(`/diaries/${diaryId}`);
    await expect(page.getByRole('link', { name: /, 1 entry$/ })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Pages' }).getByRole('link')).toHaveCount(1);
  });

  test('keeps unsaved text on this device across a reload and while offline', async ({
    page,
    context,
    request,
  }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Notebook');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);

    // Reload before the autosave fires: the local draft brings the text back and saves it.
    await editor(page).click();
    await page.keyboard.type('Typed just before closing the tab.');
    await page.waitForTimeout(500);
    await page.reload();
    await expect(editor(page)).toContainText('Typed just before closing the tab.');
    await expect(saved(page)).toBeVisible();

    await context.setOffline(true);
    await editor(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Written offline.');
    await expect(page.getByText('Offline · kept on this device')).toBeVisible();
    await context.setOffline(false);
    await expect(saved(page)).toBeVisible();

    await page.reload();
    await expect(editor(page)).toContainText('Typed just before closing the tab. Written offline.');
  });

  test('shows a conflict banner when two tabs edit the same entry', async ({
    page,
    context,
    request,
  }) => {
    const email = await createVerifiedUser(request);
    const diaryId = await createDiaryViaApi(request, email, 'Notebook');
    await signIn(page, email);
    await openTodaysPage(page, diaryId);
    await editor(page).click();
    await page.keyboard.type('First draft.');
    await expect(saved(page)).toBeVisible();

    const other = await context.newPage();
    await other.goto(page.url());
    await expect(editor(other)).toContainText('First draft.');

    await editor(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' Edited in tab one.');
    await expect(saved(page)).toBeVisible();

    await editor(other).click();
    await other.keyboard.press('End');
    await other.keyboard.type(' Edited in tab two.');
    const banner = other.getByRole('alert').filter({ hasText: 'changed in another tab' });
    await expect(banner).toBeVisible();
    await expect(other.getByText('Not saved · changed elsewhere')).toBeVisible();

    const axe = await new AxeBuilder({ page: other }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(axe.violations).toEqual([]);

    await banner.getByRole('button', { name: 'Load latest' }).click();
    await expect(banner).toBeHidden();
    await expect(editor(other)).toHaveText('First draft. Edited in tab one.');

    // Tab two can carry on from the latest version.
    await editor(other).click();
    await other.keyboard.press('End');
    await other.keyboard.type(' And tab two.');
    await expect(saved(other)).toBeVisible();
    await page.reload();
    await expect(editor(page)).toHaveText('First draft. Edited in tab one. And tab two.');
  });
});
