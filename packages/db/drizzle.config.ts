import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  casing: 'snake_case',
  dbCredentials: {
    // Only used by drizzle-kit commands that talk to a database (e.g. studio).
    url: process.env.DATABASE_OWNER_URL ?? '',
  },
});
