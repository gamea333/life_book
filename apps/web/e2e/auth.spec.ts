import { expect, test } from '@playwright/test';
import { API_URL, createVerifiedUser, emailLink, PASSWORD, signIn, uniqueEmail } from './fixtures';

test.describe('auth', () => {
  test('sign up, verify, sign in, survive a reload, sign out', async ({ page, request }) => {
    const email = uniqueEmail();
    await page.goto('/signup');
    await page.getByLabel('Your name').fill('Asha');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Check your email')).toBeVisible();

    await page.goto(await emailLink(request, email, /Verify/));
    await expect(page.getByText('Your email is verified.')).toBeVisible();
    await page.getByRole('link', { name: 'Continue' }).click();

    await signIn(page, email);
    await expect(page.getByText('Verify your email to unlock')).toBeHidden();

    // The access token lives only in memory: a reload restores the session from the cookie.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Your diaries' })).toBeVisible();

    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/login$/);

    // Signed out means signed out: the app sends us back to sign in, and a reload does not restore.
    await page.goto('/diaries');
    await expect(page).toHaveURL(/\/login\?next=%2Fdiaries$/);
  });

  test('refreshes an expired access token transparently', async ({ page, request, baseURL }) => {
    const email = await createVerifiedUser(request);
    const refreshes: number[] = [];
    page.on('response', (response) => {
      if (response.url() === `${String(baseURL)}/v1/auth/refresh`)
        refreshes.push(response.status());
    });
    await signIn(page, email);

    // Access tokens live 5 s in the e2e API. The live-events stream reconnects when its token
    // expires, so the refresh may already have happened in the background by the next click.
    await page.waitForTimeout(6_000);
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('link', { name: 'Manage devices' }).click();
    await expect(page.getByText('This device')).toBeVisible();
    expect(refreshes.length).toBeGreaterThan(0);
    expect(refreshes.every((status) => status === 200)).toBe(true);
    await expect(page).toHaveURL(/\/settings\/devices$/);
  });

  test('shows an error for wrong credentials', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('not-the-password-1');
    await page.getByRole('button', { name: 'Sign in' }).click();
    // Next.js also renders an (empty) role=alert route announcer.
    await expect(
      page.getByRole('alert').filter({ hasText: 'Email or password is incorrect.' }),
    ).toBeVisible();
  });

  test('resets a forgotten password', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    await page.goto('/forgot-password');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Send reset link' }).click();
    await expect(page.getByText('a reset link is on its way')).toBeVisible();

    await page.goto(await emailLink(request, email, /Reset/));
    const newPassword = 'copper-meadow-violin-77';
    await page.getByLabel('New password', { exact: true }).fill(newPassword);
    await page.getByLabel('Repeat new password').fill(newPassword);
    await page.getByRole('button', { name: 'Set new password' }).click();
    await expect(page.getByText('Password changed.')).toBeVisible();

    await signIn(page, email, newPassword);
  });

  test('signs out another device from the devices page', async ({ page, request }) => {
    const email = await createVerifiedUser(request);
    const other = await request.post(`${API_URL}/v1/auth/login`, {
      data: { email, password: PASSWORD, device: { name: 'Pixel 8 app', platform: 'android' } },
    });
    expect(other.status()).toBe(200);

    await signIn(page, email);
    await page.goto('/settings/devices');
    await expect(page.getByText('Pixel 8 app')).toBeVisible();
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('Pixel 8 app')).toBeHidden();
    await expect(page.getByText('This device')).toBeVisible();
  });
});
