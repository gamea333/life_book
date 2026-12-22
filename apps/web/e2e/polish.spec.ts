import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createDiaryViaApi, createVerifiedUser, signIn } from './fixtures';

const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe('on a phone', () => {
  for (const width of [320, 390]) {
    test(`every page fits a ${String(width)} px screen`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 780 });
      const email = await createVerifiedUser(request);
      const diaryId = await createDiaryViaApi(request, email, 'My diary');
      await page.goto('/');
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      await signIn(page, email);
      for (const name of ['Open navigation', 'Ask your diaries', 'Account menu']) {
        await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
      }
      for (const path of [
        '/diaries',
        `/diaries/${diaryId}`,
        `/diaries/${diaryId}/2026-12-01`,
        `/diaries/${diaryId}/weekly`,
        '/settings',
        '/settings/devices',
        '/privacy',
      ]) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(await overflow(page), path).toBeLessThanOrEqual(0);
      }
    });
  }
});

test('arrow keys turn pages, but not while writing', async ({ page, request }) => {
  const email = await createVerifiedUser(request);
  const diaryId = await createDiaryViaApi(request, email, 'My diary');
  await signIn(page, email);
  await page.goto(`/diaries/${diaryId}/2026-12-02`);
  const text = page.getByRole('textbox', { name: / text$/ }).first();
  await expect(text).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/2026-11-30$/);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/2026-12-02$/);
  // The old page leaves once it has turned.
  await expect(text).toHaveCount(1);
  await text.click();
  await page.keyboard.type('ab');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('x');
  await expect(text).toHaveText('axb');
  await expect(page).toHaveURL(/2026-12-02$/);
});

test('can be installed and shared, and explains a wrong address', async ({ page, request }) => {
  const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
    start_url: string;
    icons: { src: string }[];
  };
  expect(manifest.start_url).toBe('/diaries');
  const landing = await page.goto('/');
  expect(landing?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  const shared = await page.locator('meta[property="og:image"]').getAttribute('content');
  const pictures = [...manifest.icons.map((icon) => icon.src), new URL(shared ?? '').pathname];
  for (const src of pictures) {
    const res = await request.get(src);
    expect(res.headers()['content-type'], src).toBe('image/png');
  }
  expect(await (await request.get('/robots.txt')).text()).toContain('Disallow: /diaries');

  const missing = await page.goto('/no-such-page');
  expect(missing?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations).toEqual([]);
});

test('a form sent before the page has loaded keeps the password out of the address', async ({
  request,
}) => {
  // The sign-in form is drawn in the browser only, so it cannot be sent early.
  for (const path of ['/signup', '/forgot-password']) {
    const html = await (await request.get(path)).text();
    expect(/<form[^>]*>/.exec(html)?.[0], path).toContain('method="post"');
  }
});
