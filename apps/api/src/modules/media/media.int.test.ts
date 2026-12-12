import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createEncryptStream } from '@lifebook/crypto';
import { schema } from '@lifebook/db';
import { insertTestEntry } from '@lifebook/db/testing';
import type { MediaListResponse, PlaybackTokenResponse, Problem } from '@lifebook/shared';
import { storageKeys } from '@lifebook/storage';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { bearer, signedInUser } from '../../../test/auth-helpers';
import { createTestApp, isolatedDatabase } from '../../../test/test-app';

const { entries, mediaAssets } = schema;
const MiB = 1024 * 1024;
const CHUNK = 64 * 1024;

const { app, mailer, services, owner, close } = await createTestApp({
  database: await isolatedDatabase(),
  storageBucket: 'media-int-test',
});
afterAll(close);

/** A signed-in user with an entry whose processed files are stored, encrypted. */
async function userWithMedia() {
  const { session } = await signedInUser(app, mailer);
  const userId = session.user.id;
  const token = session.accessToken;
  const { entryId } = await insertTestEntry(owner.db, { userId, status: 'READY', type: 'video' });
  const keys = await services.keyService.getUserKeys(userId);

  async function addAsset(
    kind: 'video_720p' | 'thumbnail' | 'original_inbox',
    plaintext: Buffer,
    mime: string,
  ) {
    const id = randomUUID();
    const storageKey = storageKeys.media(userId, entryId, `${kind}-${id}`);
    const encrypt = createEncryptStream({
      key: keys.media,
      assetId: id,
      plaintextSize: plaintext.length,
    });
    await services.objectStore.putStream(
      storageKey,
      Readable.from([plaintext]).pipe(encrypt),
      'application/octet-stream',
    );
    await owner.db.insert(mediaAssets).values({
      id,
      entryId,
      userId,
      kind,
      storageKey,
      mime,
      sizeBytes: plaintext.length,
      encrypted: kind !== 'original_inbox',
      chunkSize: CHUNK,
      keyVersion: 1,
      durationSeconds: kind === 'video_720p' ? 12.5 : null,
      width: 640,
      height: 360,
    });
    return { id, storageKey, plaintext };
  }

  return { userId, token, entryId, addAsset };
}

const stream = (assetId: string, playback: string | undefined, range?: string) =>
  app.inject({
    method: 'GET',
    url: `/v1/media/${assetId}/stream${playback ? `?t=${playback}` : ''}`,
    headers: range ? { range } : {},
  });

async function playbackToken(accessToken: string, assetId: string) {
  const res = await app.inject({
    method: 'GET',
    url: `/v1/media/${assetId}/token`,
    headers: bearer(accessToken),
  });
  return { res, token: res.statusCode === 200 ? res.json<PlaybackTokenResponse>().token : '' };
}

describe('media streaming', () => {
  it("lists an entry's playable files and hides the raw upload", async () => {
    const { token, entryId, addAsset } = await userWithMedia();
    const video = await addAsset('video_720p', randomBytes(1000), 'video/mp4');
    await addAsset('thumbnail', randomBytes(100), 'image/jpeg');
    await addAsset('original_inbox', randomBytes(100), 'video/mp4');

    const res = await app.inject({
      method: 'GET',
      url: `/v1/entries/${entryId}/media`,
      headers: bearer(token),
    });
    expect(res.statusCode).toBe(200);
    const { items } = res.json<MediaListResponse>();
    expect(items.map((i) => i.kind).sort()).toEqual(['thumbnail', 'video_720p']);
    expect(items.find((i) => i.id === video.id)).toEqual({
      id: video.id,
      entryId,
      kind: 'video_720p',
      mime: 'video/mp4',
      durationSeconds: 12.5,
      width: 640,
      height: 360,
    });
  });

  it('serves the whole file decrypted, with seeking enabled', async () => {
    const { token, addAsset } = await userWithMedia();
    const file = await addAsset('video_720p', randomBytes(3 * CHUNK + 123), 'video/mp4');
    const { token: playback } = await playbackToken(token, file.id);

    const res = await stream(file.id, playback);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(file.plaintext)).toBe(true);
    expect(res.headers).toMatchObject({
      'content-type': 'video/mp4',
      'accept-ranges': 'bytes',
      'content-length': String(file.plaintext.length),
      'cache-control': 'private, no-store',
      'cross-origin-resource-policy': 'cross-origin',
    });
  });

  it('returns exactly the requested bytes for ranges, including across chunk and read boundaries', async () => {
    const { token, addAsset } = await userWithMedia();
    // 9 MiB + a bit: more than two 4 MiB storage reads.
    const file = await addAsset('video_720p', randomBytes(9 * MiB + 4321), 'video/mp4');
    const size = file.plaintext.length;
    const { token: playback } = await playbackToken(token, file.id);

    const cases: [string, number, number][] = [
      ['bytes=0-0', 0, 0],
      ['bytes=0-99', 0, 99],
      [`bytes=${String(CHUNK - 5)}-${String(CHUNK + 5)}`, CHUNK - 5, CHUNK + 5],
      ['bytes=4194000-4195000', 4_194_000, 4_195_000],
      [`bytes=${String(size - 10)}-`, size - 10, size - 1],
      ['bytes=-500', size - 500, size - 1],
      [`bytes=100-${String(size + 999)}`, 100, size - 1],
      [`bytes=0-${String(size - 1)}`, 0, size - 1],
    ];
    for (const [header, start, end] of cases) {
      const res = await stream(file.id, playback, header);
      expect(res.statusCode, header).toBe(206);
      expect(res.headers['content-range'], header).toBe(
        `bytes ${String(start)}-${String(end)}/${String(size)}`,
      );
      expect(res.headers['content-length'], header).toBe(String(end - start + 1));
      expect(res.rawPayload.equals(file.plaintext.subarray(start, end + 1)), header).toBe(true);
    }
  });

  it('answers 416 for a range past the end and ignores ranges it cannot read', async () => {
    const { token, addAsset } = await userWithMedia();
    const file = await addAsset('video_720p', randomBytes(5000), 'video/mp4');
    const { token: playback } = await playbackToken(token, file.id);

    const past = await stream(file.id, playback, 'bytes=5000-');
    expect(past.statusCode).toBe(416);
    expect(past.headers['content-range']).toBe('bytes */5000');

    for (const header of ['bytes=9-2', 'bytes=0-1,5-6', 'pages=1-2']) {
      const res = await stream(file.id, playback, header);
      expect(res.statusCode, header).toBe(200);
      expect(res.rawPayload.equals(file.plaintext), header).toBe(true);
    }
  });

  it('plays an empty-looking edge: a one-byte file', async () => {
    const { token, addAsset } = await userWithMedia();
    const file = await addAsset('thumbnail', Buffer.from([7]), 'image/jpeg');
    const { token: playback } = await playbackToken(token, file.id);
    const res = await stream(file.id, playback, 'bytes=0-0');
    expect(res.statusCode).toBe(206);
    expect([...res.rawPayload]).toEqual([7]);
  });

  describe('access', () => {
    it('refuses other users, even with their own valid token', async () => {
      const alice = await userWithMedia();
      const bob = await userWithMedia();
      const file = await alice.addAsset('video_720p', randomBytes(2000), 'video/mp4');

      // Bob cannot get a token for, or list, Alice's media.
      expect((await playbackToken(bob.token, file.id)).res.statusCode).toBe(404);
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/v1/entries/${alice.entryId}/media`,
            headers: bearer(bob.token),
          })
        ).statusCode,
      ).toBe(404);
      // A token Bob signs himself for Alice's asset finds nothing under his identity.
      const forged = (await services.playbackTokens.sign({ userId: bob.userId, assetId: file.id }))
        .token;
      expect((await stream(file.id, forged)).statusCode).toBe(404);
    });

    it.each([
      ['no token', () => undefined],
      ['a garbage token', () => 'not.a.token'],
    ])('rejects %s', async (_name, pick) => {
      const { addAsset } = await userWithMedia();
      const file = await addAsset('video_720p', randomBytes(100), 'video/mp4');
      const res = await stream(file.id, pick());
      expect(res.statusCode).toBe(401);
      expect(res.json<Problem>().code).toBe('AUTH_REQUIRED');
    });

    it("rejects an expired token, another file's token and an access token", async () => {
      const { userId, token, addAsset } = await userWithMedia();
      const a = await addAsset('video_720p', randomBytes(100), 'video/mp4');
      const b = await addAsset('thumbnail', randomBytes(100), 'image/jpeg');

      const expired = (await services.playbackTokens.sign({ userId, assetId: a.id }, -10)).token;
      const expiredRes = await stream(a.id, expired);
      expect(expiredRes.statusCode).toBe(401);
      expect(expiredRes.json<Problem>().code).toBe('AUTH_TOKEN_EXPIRED');

      const { token: tokenForB } = await playbackToken(token, b.id);
      expect((await stream(a.id, tokenForB)).statusCode).toBe(401);
      // Login tokens are for the API, not for streaming.
      expect((await stream(a.id, token)).statusCode).toBe(401);
    });

    it('stops serving once the entry is deleted', async () => {
      const { entryId, token, addAsset } = await userWithMedia();
      const file = await addAsset('video_720p', randomBytes(100), 'video/mp4');
      const { token: playback } = await playbackToken(token, file.id);
      expect((await stream(file.id, playback)).statusCode).toBe(200);

      await owner.db.update(entries).set({ deletedAt: new Date() }).where(eq(entries.id, entryId));
      expect((await stream(file.id, playback)).statusCode).toBe(404);
      expect((await playbackToken(token, file.id)).res.statusCode).toBe(404);
    });

    it('never serves the raw upload', async () => {
      const { userId, token, addAsset } = await userWithMedia();
      const raw = await addAsset('original_inbox', randomBytes(100), 'video/mp4');
      expect((await playbackToken(token, raw.id)).res.statusCode).toBe(404);
      const forged = (await services.playbackTokens.sign({ userId, assetId: raw.id })).token;
      expect((await stream(raw.id, forged)).statusCode).toBe(404);
    });
  });

  it('does not serve data from a tampered object', async () => {
    const { token, addAsset } = await userWithMedia();
    const file = await addAsset('video_720p', randomBytes(CHUNK * 2), 'video/mp4');
    const { token: playback } = await playbackToken(token, file.id);

    // Flip one ciphertext byte inside the first chunk and store the object again.
    const object = await services.objectStore.getObject(file.storageKey);
    const bytes: Buffer[] = [];
    for await (const part of object?.body ?? []) bytes.push(part as Buffer);
    const tampered = Buffer.concat(bytes);
    tampered[40] = (tampered[40] ?? 0) ^ 0xff;
    await services.objectStore.putStream(
      file.storageKey,
      Readable.from([tampered]),
      'application/octet-stream',
    );

    const res = await stream(file.id, playback, 'bytes=0-99');
    // Authentication fails before any byte is sent, so no (wrong) data leaves the server.
    expect(res.statusCode).toBe(500);
    expect(res.json<Problem>().code).toBe('INTERNAL');
    expect(res.rawPayload.includes(file.plaintext.subarray(0, 100))).toBe(false);
  });
});
