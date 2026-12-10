import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isolatedDatabase } from '../test/isolated-database';
import { findEmailToken, findRefreshToken, findUserByEmail } from './auth-lookups';
import { createDatabase } from './client';
import { devices, emailTokens, refreshTokens, users } from './schema';

const urls = await isolatedDatabase();
const owner = createDatabase({ url: urls.ownerUrl, maxConnections: 2 });
const app = createDatabase({ url: urls.appUrl, maxConnections: 2 });

const hash = (value: string) => createHash('sha256').update(value).digest();
const email = `${randomUUID()}@Example.dev`;
let userId: string;

beforeAll(async () => {
  const [user] = await owner.db
    .insert(users)
    .values({ email, displayName: 'Lookup', passwordHash: '$argon2id$fake' })
    .returning({ id: users.id });
  userId = user?.id ?? '';
  const [device] = await owner.db
    .insert(devices)
    .values({ userId, name: 'web', platform: 'web' })
    .returning({ id: devices.id });
  await owner.db.insert(refreshTokens).values({
    userId,
    deviceId: device?.id ?? '',
    familyId: randomUUID(),
    tokenHash: hash('refresh-token'),
    expiresAt: new Date(Date.now() + 60_000),
  });
  await owner.db.insert(emailTokens).values({
    userId,
    purpose: 'verify',
    tokenHash: hash('verify-token'),
    expiresAt: new Date(Date.now() + 60_000),
  });
});

afterAll(async () => {
  await Promise.all([owner.close(), app.close()]);
});

describe('pre-auth lookup functions (app role, no app.user_id)', () => {
  it('the app role cannot read users directly without a user context', async () => {
    const { rows } = await app.pool.query('SELECT count(*)::int AS n FROM users');
    expect(rows[0]).toEqual({ n: 0 });
  });

  it('finds a user by email case-insensitively, returning only login fields', async () => {
    const found = await findUserByEmail(app.db, email.toLowerCase());
    expect(found).toEqual({
      id: userId,
      passwordHash: '$argon2id$fake',
      emailVerifiedAt: null,
      status: 'active',
    });
    expect(await findUserByEmail(app.db, 'nobody@example.dev')).toBeNull();
  });

  it('finds refresh and email tokens only by exact hash (and purpose)', async () => {
    expect((await findRefreshToken(app.db, hash('refresh-token')))?.userId).toBe(userId);
    expect(await findRefreshToken(app.db, hash('other'))).toBeNull();
    expect((await findEmailToken(app.db, hash('verify-token'), 'verify'))?.userId).toBe(userId);
    expect(await findEmailToken(app.db, hash('verify-token'), 'reset')).toBeNull();
  });

  it('PUBLIC cannot execute the functions', async () => {
    const { rows } = await owner.pool.query<{ granted: boolean }>(
      `SELECT has_function_privilege('public', 'auth_find_user_by_email(citext)', 'EXECUTE') AS granted`,
    );
    expect(rows[0]?.granted).toBe(false);
  });
});
