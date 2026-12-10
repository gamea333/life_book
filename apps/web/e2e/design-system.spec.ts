import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const PAGES = [
  { path: '/dev/ui', heading: 'Design system' },
  { path: '/login', heading: 'Welcome back' },
  { path: '/signup', heading: 'Create your Lifebook' },
];

test.describe('accessibility', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    for (const { path, heading } of PAGES) {
      test(`${path} has no WCAG A/AA violations (${colorScheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.goto(path);
        await expect(page.getByRole('heading', { name: heading })).toBeVisible();

        const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
      });
    }
  }
});
