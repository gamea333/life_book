import { expect, test, type Page } from '@playwright/test';
import { uniqueEmail } from './fixtures';

/** Plays Google's sign-in page: sends the visitor straight back as `email`. */
async function playGoogle(page: Page, email: string, answer: Record<string, string> = {}) {
  await page.route('https://accounts.google.com/**', async (route) => {
    const asked = new URL(route.request().url()).searchParams;
    expect(asked.get('code_challenge_method')).toBe('S256');
    const back = new URL(asked.get('redirect_uri') ?? '');
    const code = Buffer.from(
      JSON.stringify({ email, challenge: asked.get('code_challenge') }),
    ).toString('base64url');
    back.search = new URLSearchParams({
      state: asked.get('state') ?? '',
      code,
      ...answer,
    }).toString();
    await route.fulfill({ status: 302, headers: { location: back.href } });
  });
}

test('signs in with Google, comes back to the page asked for, and deletes the account', async ({
  page,
}) => {
  await playGoogle(page, uniqueEmail());
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page).toHaveURL(/\/settings$/);

  // There is no password to ask for.
  await page.getByRole('button', { name: 'Delete my account' }).click();
  await expect(page.getByLabel('Password')).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page).toHaveURL(/\/login/);
});

test('ignores an answer from Google that this tab did not ask for', async ({ page }) => {
  await playGoogle(page, uniqueEmail(), { state: 'someone-else' });
  await page.goto('/login');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(page.getByText('The sign-in with Google was not finished.')).toBeVisible();
  await page.goto('/diaries');
  await expect(page).toHaveURL(/\/login/);
});
