import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { createEncryptStream, UserKeyNotFoundError } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import type {
  ExportListResponse,
  ExportResponse,
  ExportTokenResponse,
  SettingsResponse,
} from '@lifebook/shared';
import { storageKeys } from '@lifebook/storage';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, login, PASSWORD, refresh, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { auditLog, exports, outbox, userKeys, users } = schema;
const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
  storageBucket: 'account-int-test',
});
afterAll(close);

async function user() {
  const { email, session } = await signedInUser(app, mailer);
  return {
    email,
    userId: session.user.id,
    refreshToken: session.refreshToken ?? '',
    headers: bearer(session.accessToken),
  };
}

const auditActions = async (userId: string) =>
  (await owner.db.select().from(auditLog).where(eq(auditLog.userId, userId))).map((a) => a.action);

describe('settings', () => {
  it('turns AI consent on and off, auditing each change', async () => {
    const { userId, headers } = await user();
    const initial = await app.inject({ method: 'GET', url: '/v1/settings', headers });
    expect(initial.json<SettingsResponse>()).toEqual({ aiConsent: false, aiConsentAt: null });

    const on = await app.inject({
      method: 'PATCH',
      url: '/v1/settings',
      headers,
      payload: { aiConsent: true },
    });
    expect(on.statusCode).toBe(200);
    expect(on.json<SettingsResponse>().aiConsent).toBe(true);
    expect(on.json<SettingsResponse>().aiConsentAt).not.toBeNull();
    // Unchanged: no second audit record.
    await app.inject({
      method: 'PATCH',
      url: '/v1/settings',
      headers,
      payload: { aiConsent: true },
    });
    const off = await app.inject({
      method: 'PATCH',
      url: '/v1/settings',
      headers,
      payload: { aiConsent: false },
    });
    expect(off.json<SettingsResponse>()).toEqual({ aiConsent: false, aiConsentAt: null });

    const actions = await auditActions(userId);
    expect(actions.filter((a) => a.startsWith('ai_consent'))).toEqual([
      'ai_consent_granted',
      'ai_consent_withdrawn',
    ]);
  });

  it('needs a signed-in user and a boolean', async () => {
    const { headers } = await user();
    expect((await app.inject({ method: 'GET', url: '/v1/settings' })).statusCode).toBe(401);
    const bad = await app.inject({
      method: 'PATCH',
      url: '/v1/settings',
      headers,
      payload: { aiConsent: 'yes' },
    });
    expect(bad.statusCode).toBe(422);
  });
});

describe('account export', () => {
  const requestExport = (headers: Record<string, string>) =>
    app.inject({ method: 'POST', url: '/v1/account/export', headers });

  it('queues one export at a time and lists it', async () => {
    const { headers } = await user();
    const first = await requestExport(headers);
    expect(first.statusCode).toBe(202);
    const created = first.json<ExportResponse>();
    expect(created).toMatchObject({ status: 'pending', sizeBytes: null, expiresAt: null });

    // Scenario P5: asking again while it is built returns the same export.
    const again = await requestExport(headers);
    expect(again.json<ExportResponse>().id).toBe(created.id);
    const events = await owner.db
      .select()
      .from(outbox)
      .where(
        and(eq(outbox.aggregateId, created.id), eq(outbox.eventType, 'account.export_requested')),
      );
    expect(events).toHaveLength(1);

    const list = await app.inject({ method: 'GET', url: '/v1/account/exports', headers });
    expect(list.json<ExportListResponse>().items.map((e) => e.id)).toEqual([created.id]);
    const one = await app.inject({
      method: 'GET',
      url: `/v1/account/exports/${created.id}`,
      headers,
    });
    expect(one.json<ExportResponse>().status).toBe('pending');

    // Not downloadable until ready.
    const token = await app.inject({
      method: 'GET',
      url: `/v1/account/exports/${created.id}/token`,
      headers,
    });
    expect(token.statusCode).toBe(404);
  });

  it("downloads a ready export decrypted, only with that export's token", async () => {
    const { userId, headers } = await user();
    const created = (await requestExport(headers)).json<ExportResponse>();
    // What the export_account job leaves behind (tested in the worker).
    const zip = randomBytes(200_000);
    const keys = await services.keyService.getUserKeys(userId);
    const storageKey = storageKeys.export(userId, created.id);
    await services.objectStore.putStream(
      storageKey,
      Readable.from([zip]).pipe(
        createEncryptStream({ key: keys.media, assetId: created.id, plaintextSize: zip.length }),
      ),
      'application/octet-stream',
    );
    await owner.db
      .update(exports)
      .set({
        status: 'ready',
        storageKey,
        sizeBytes: zip.length,
        completedAt: new Date(),
        expiresAt: new Date(Date.now() + 3_600_000),
      })
      .where(eq(exports.id, created.id));

    const issued = await app.inject({
      method: 'GET',
      url: `/v1/account/exports/${created.id}/token`,
      headers,
    });
    expect(issued.statusCode).toBe(200);
    const { token } = issued.json<ExportTokenResponse>();

    const file = await app.inject({
      method: 'GET',
      url: `/v1/account/exports/${created.id}/file?t=${token}`,
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/zip');
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="lifebook-export-/);
    expect(file.rawPayload.equals(zip)).toBe(true);

    expect(
      (await app.inject({ method: 'GET', url: `/v1/account/exports/${created.id}/file` }))
        .statusCode,
    ).toBe(401);
    // A media playback token is not a download token.
    const media = await services.playbackTokens.sign({ userId, assetId: created.id });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/account/exports/${created.id}/file?t=${media.token}`,
        })
      ).statusCode,
    ).toBe(401);

    // Past its 24 hours it is gone, even before the expiry job runs.
    await owner.db
      .update(exports)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(exports.id, created.id));
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/v1/account/exports/${created.id}/file?t=${token}`,
        })
      ).statusCode,
    ).toBe(404);
  });

  it("keeps each user's exports to themselves", async () => {
    const a = await user();
    const b = await user();
    const created = (await requestExport(a.headers)).json<ExportResponse>();
    const res = await app.inject({
      method: 'GET',
      url: `/v1/account/exports/${created.id}`,
      headers: b.headers,
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('account deletion', () => {
  const deleteAccount = (headers: Record<string, string>, password: string) =>
    app.inject({ method: 'POST', url: '/v1/account/delete', headers, payload: { password } });

  it('refuses a wrong password without signing the user out', async () => {
    const { userId, headers } = await user();
    const res = await deleteAccount(headers, 'not-my-password-at-all');
    expect(res.statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers })).statusCode).toBe(200);
    expect(await auditActions(userId)).toContain('delete_account_denied');
  });

  it('signs out everywhere and destroys the key at once', async () => {
    const { email, userId, headers, refreshToken } = await user();
    const res = await deleteAccount(headers, PASSWORD);
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'deleting' });

    // Every session is over: the access token, the refresh token, and signing in again.
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers })).statusCode).toBe(401);
    expect((await refresh(app, refreshToken)).statusCode).toBe(401);
    expect((await login(app, email)).statusCode).toBe(401);

    // Crypto-shredded: the key is gone, so nothing stored can be decrypted any more.
    expect(await owner.db.select().from(userKeys).where(eq(userKeys.userId, userId))).toEqual([]);
    await expect(services.keyService.getUserKeys(userId)).rejects.toBeInstanceOf(
      UserKeyNotFoundError,
    );

    const [row] = await owner.db.select().from(users).where(eq(users.id, userId));
    expect(row?.status).toBe('deleting');
    const events = await owner.db
      .select()
      .from(outbox)
      .where(
        and(eq(outbox.aggregateId, userId), eq(outbox.eventType, 'account.deletion_requested')),
      );
    expect(events).toHaveLength(1);
    expect(await auditActions(userId)).toContain('delete_account');
  });
});
