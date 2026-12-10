import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Playwright specs in e2e/ run with `pnpm e2e`, not Vitest.
  test: { include: ['src/**/*.test.{ts,tsx}'] },
});
