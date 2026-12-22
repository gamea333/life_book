import { setAppRoleLogin } from './app-role-login';
import { runMigrations } from './migrate';

const url = process.env.DATABASE_OWNER_URL;
if (!url) {
  console.error('DATABASE_OWNER_URL is required to run migrations');
  process.exit(1);
}

try {
  await runMigrations(url);
  console.log('migrations applied');
  if (process.env.SET_APP_ROLE_LOGIN === 'true') {
    await setAppRoleLogin(url, process.env.DATABASE_URL ?? '');
    console.log('app role can log in');
  }
} catch (error) {
  console.error('migration failed:', error);
  process.exit(1);
}
