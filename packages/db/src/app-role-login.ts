import pg from 'pg';

/**
 * Lets the app role named in `appUrl` log in with that URL's password. Migrations create the
 * role without a login; a server with a shell sets one by hand, a managed host runs this instead.
 * Safe to repeat on every start.
 */
export async function setAppRoleLogin(ownerUrl: string, appUrl: string): Promise<void> {
  const { username, password } = new URL(appUrl);
  const role = decodeURIComponent(username);
  const secret = decodeURIComponent(password);
  if (!role || !secret) throw new Error('DATABASE_URL must name the app role and its password');
  if (role === decodeURIComponent(new URL(ownerUrl).username)) {
    throw new Error('DATABASE_URL must not use the owner role: it bypasses row-level security');
  }
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(
      `ALTER ROLE ${client.escapeIdentifier(role)} LOGIN PASSWORD ${client.escapeLiteral(secret)}`,
    );
  } finally {
    await client.end();
  }
}
