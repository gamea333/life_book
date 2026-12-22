import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { API_URL } from './fixtures';

test.describe('landing page', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`leads to the demo accessibly (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
      expect(axe.violations).toEqual([]);
      await page.getByRole('link', { name: 'Try it free' }).click();
      await expect(page).toHaveURL(/\/try$/);
    });
  }

  test('a sleeping server delays the demo and the session, but loses neither', async ({ page }) => {
    let asleep = true;
    // Nothing on the API's address answers while it sleeps; the website itself still does.
    await page.route(`${API_URL}/**`, (route) => (asleep ? route.abort() : route.continue()));

    await page.goto('/try');
    await page.getByRole('button', { name: 'Start without AI' }).click();
    await expect(page.getByText('Starting your demo')).toBeVisible();
    await expect(page.getByText(/waking up now/)).toBeVisible();
    asleep = false;
    await expect(page.getByRole('heading', { name: 'Your diaries' })).toBeVisible();

    // The refresh cookie belongs to the website, not to the API's address.
    const cookies = await page.context().cookies(`${new URL(page.url()).origin}/v1/auth/refresh`);
    expect(cookies.find((c) => c.name === 'lb_refresh')).toMatchObject({ httpOnly: true });

    asleep = true;
    await page.reload();
    await expect(page.getByText(/waking up now/)).toBeVisible();
    asleep = false;
    await expect(page.getByRole('heading', { name: 'Your diaries' })).toBeVisible();

    // Signed in, the front page goes on to the diaries.
    await page.goto('/');
    await expect(page).toHaveURL(/\/diaries$/);
  });
});
