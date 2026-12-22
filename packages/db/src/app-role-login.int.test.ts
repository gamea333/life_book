import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { isolatedDatabase } from '../test/isolated-database';
import { setAppRoleLogin } from './app-role-login';

const urls = await isolatedDatabase();
const owner = new pg.Client({ connectionString: urls.ownerUrl });
await owner.connect();
// A separate role: the shared app role's password must not change under other test files.
const role = 'login_check_role';
await owner.query(`CREATE ROLE ${role} NOLOGIN`);

afterAll(async () => {
  await owner.query(`DROP ROLE ${role}`);
  await owner.end();
});

describe('setAppRoleLogin', () => {
  it('lets the role in the app URL log in with its password, and may be repeated', async () => {
    const url = new URL(urls.appUrl);
    url.username = role;
    url.password = encodeURIComponent("it's a p@ss/word");
    await setAppRoleLogin(urls.ownerUrl, url.href);
    await setAppRoleLogin(urls.ownerUrl, url.href);

    const client = new pg.Client({ connectionString: url.href });
    await client.connect();
    const { rows } = await client.query<{ u: string }>('SELECT current_user AS u');
    await client.end();
    expect(rows[0]?.u).toBe(role);
  });

  it('refuses the owner role, which bypasses row-level security', async () => {
    await expect(setAppRoleLogin(urls.ownerUrl, urls.ownerUrl)).rejects.toThrow(/owner role/);
  });
});
