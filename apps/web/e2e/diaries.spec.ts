import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { API_URL, createVerifiedUser, PASSWORD, signIn } from './fixtures';

const diaryList = (page: Page) => page.getByRole('list', { name: 'Diaries', exact: true });
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Diaries' });

async function createDiary(page: Page, template: string, name: string) {
  await page.getByRole('button', { name: 'New diary' }).click();
  const dialog = page.getByRole('dialog', { name: 'New diary' });
  await dialog.getByText(template, { exact: true }).click();
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Create diary' }).click();
  await expect(diaryList(page).getByRole('link', { name })).toBeVisible();
}

async function cardAction(page: Page, diary: string, action: string) {
  await page.getByRole('button', { name: `Actions for ${diary}` }).click();
  await page.getByRole('menuitem', { name: action }).click();
}

test.describe('diaries dashboard', () => {
  test('creates, reorders, edits, archives and deletes diaries', async ({ page, request }) => {
    await signIn(page, await createVerifiedUser(request));
    await expect(page.getByText('Start your first diary')).toBeVisible();

    await createDiary(page, 'Gym', 'Lifting log');
    await createDiary(page, 'Personal', 'Morning pages');
    await expect(sidebar(page).getByRole('link', { name: 'Lifting log' })).toBeVisible();

    // Keyboard reorder: pick up, move left, drop (dnd-kit measures between steps).
    await page.getByRole('button', { name: 'Reorder Morning pages' }).focus();
    for (const key of ['Space', 'ArrowLeft', 'Space']) {
      await page.keyboard.press(key);
      await page.waitForTimeout(250);
    }
    await expect(diaryList(page).getByRole('link')).toHaveText(['Morning pages', 'Lifting log']);
    await page.reload();
    await expect(diaryList(page).getByRole('link')).toHaveText(['Morning pages', 'Lifting log']);

    await cardAction(page, 'Lifting log', 'Edit');
    const edit = page.getByRole('dialog', { name: 'Edit diary' });
    await edit.getByLabel('Name').fill('Lifting log 2026');
    await edit.getByRole('button', { name: 'Save' }).click();
    await page.reload();
    await expect(diaryList(page).getByRole('link', { name: 'Lifting log 2026' })).toBeVisible();

    await cardAction(page, 'Morning pages', 'Archive');
    await expect(diaryList(page).getByRole('link', { name: 'Morning pages' })).toBeHidden();
    await expect(sidebar(page).getByRole('link', { name: 'Morning pages' })).toBeHidden();
    await page.getByRole('button', { name: 'Archived (1)' }).click();
    await cardAction(page, 'Morning pages', 'Unarchive');
    await expect(diaryList(page).getByRole('link', { name: 'Morning pages' })).toBeVisible();

    await cardAction(page, 'Lifting log 2026', 'Delete');
    await page.getByRole('button', { name: 'Delete diary' }).click();
    await expect(diaryList(page).getByRole('link', { name: 'Lifting log 2026' })).toBeHidden();
    await page.reload();
    await expect(diaryList(page).getByRole('link')).toHaveText(['Morning pages']);
  });

  test('rolls back optimistic changes when the server fails', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const login = await request.post(`${API_URL}/v1/auth/login`, {
      data: { email, password: PASSWORD, device: { name: 'setup', platform: 'web' } },
    });
    const { accessToken } = (await login.json()) as { accessToken: string };
    await request.put(`${API_URL}/v1/diaries/${crypto.randomUUID()}`, {
      headers: { authorization: `Bearer ${accessToken}` },
      data: { name: 'Keep me' },
    });
    await signIn(page, email);

    await page.route('**/v1/diaries/*', (route) =>
      ['DELETE', 'PATCH'].includes(route.request().method())
        ? route.fulfill({
            status: 500,
            contentType: 'application/problem+json',
            body: JSON.stringify({ code: 'INTERNAL', status: 500 }),
          })
        : route.continue(),
    );

    await cardAction(page, 'Keep me', 'Delete');
    await page.getByRole('button', { name: 'Delete diary' }).click();
    await expect(page.getByText('Could not delete the diary.')).toBeVisible();
    await expect(diaryList(page).getByRole('link', { name: 'Keep me' })).toBeVisible();

    await cardAction(page, 'Keep me', 'Edit');
    const edit = page.getByRole('dialog', { name: 'Edit diary' });
    await edit.getByLabel('Name').fill('Renamed');
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Could not save your changes.')).toBeVisible();
    await expect(diaryList(page).getByRole('link', { name: 'Keep me' })).toBeVisible();
  });

  test('dashboard and diary dialog have no WCAG A/AA violations', async ({ page, request }) => {
    await signIn(page, await createVerifiedUser(request));
    await createDiary(page, 'Travel', 'Lisbon 2026');
    const axe = () => new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect((await axe()).violations.map((v) => v.id)).toEqual([]);

    await page.getByRole('button', { name: 'New diary' }).click();
    await expect(page.getByRole('dialog', { name: 'New diary' })).toBeVisible();
    expect((await axe()).violations.map((v) => v.id)).toEqual([]);
  });
});
