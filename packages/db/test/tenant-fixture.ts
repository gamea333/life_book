import { randomUUID } from 'node:crypto';
import type { Database } from '../src/client';
import * as s from '../src/schema';

const CIPHERTEXT = Buffer.from('not-real-ciphertext');

function first<T>(rows: T[]): T {
  const [row] = rows;
  if (!row) throw new Error('insert returned no rows');
  return row;
}

/** Inserts exactly one row into every user-owned table for a new user. Requires an RLS-bypassing connection. */
export async function createTenant(db: Database): Promise<string> {
  const { id: userId } = first(
    await db
      .insert(s.users)
      .values({ email: `${randomUUID()}@test.dev`, displayName: 'Test User' })
      .returning({ id: s.users.id }),
  );
  const k = { keyVersion: 1 };

  await db
    .insert(s.oauthAccounts)
    .values({ userId, provider: 'google', providerUserId: randomUUID() });
  const device = first(
    await db
      .insert(s.devices)
      .values({ userId, name: 'Test browser', platform: 'web' })
      .returning({ id: s.devices.id }),
  );
  await db.insert(s.refreshTokens).values({
    userId,
    deviceId: device.id,
    familyId: randomUUID(),
    tokenHash: Buffer.from(randomUUID()),
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(s.emailTokens).values({
    userId,
    purpose: 'verify',
    tokenHash: Buffer.from(randomUUID()),
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(s.userKeys).values({ userId, wrappedDek: CIPHERTEXT, kekVersion: 1 });

  const diary = first(
    await db
      .insert(s.diaries)
      .values({ userId, nameEnc: CIPHERTEXT, ...k })
      .returning({ id: s.diaries.id }),
  );
  const diaryId = diary.id;
  const entry = first(
    await db
      .insert(s.entries)
      .values({
        userId,
        diaryId,
        entryDate: '2026-12-01',
        recordedAt: new Date(),
        tzOffsetMinutes: 330,
        type: 'audio',
        contentEnc: CIPHERTEXT,
        ...k,
      })
      .returning({ id: s.entries.id }),
  );
  const entryId = entry.id;

  await db.insert(s.mediaAssets).values({
    userId,
    entryId,
    kind: 'audio_normalized',
    storageKey: `media/${userId}/${entryId}/audio`,
    mime: 'audio/ogg',
    sizeBytes: 1024,
  });
  await db.insert(s.uploads).values({
    userId,
    entryId,
    storageKey: `inbox/${userId}/${randomUUID()}`,
    s3UploadId: randomUUID(),
    mime: 'audio/webm',
    sizeBytes: 1024,
    partSize: 8 * 1024 * 1024,
    expiresAt: new Date(Date.now() + 60_000),
  });
  await db.insert(s.transcripts).values({
    userId,
    entryId,
    textEnc: CIPHERTEXT,
    segmentsEnc: CIPHERTEXT,
    provider: 'fake',
    model: 'fake',
    ...k,
  });
  await db.insert(s.transcriptParts).values({
    userId,
    entryId,
    assetId: randomUUID(),
    ordinal: 0,
    resultEnc: CIPHERTEXT,
    provider: 'fake',
    model: 'fake',
    ...k,
  });
  await db.insert(s.entryInsights).values({ userId, entryId, tags: ['test'], moodScore: 1, ...k });
  await db.insert(s.chunks).values({
    userId,
    entryId,
    diaryId,
    entryDate: '2026-12-01',
    source: 'transcript',
    ordinal: 0,
    textEnc: CIPHERTEXT,
    embedding: Array.from({ length: s.EMBEDDING_DIMENSIONS }, () => Math.random()),
    ...k,
  });
  await db.insert(s.summaries).values({
    userId,
    diaryId,
    period: 'day',
    periodStart: '2026-12-01',
    periodEnd: '2026-12-01',
  });
  const conversation = first(
    await db
      .insert(s.conversations)
      .values({ userId, ...k })
      .returning({ id: s.conversations.id }),
  );
  await db.insert(s.messages).values({
    userId,
    conversationId: conversation.id,
    role: 'user',
    contentEnc: CIPHERTEXT,
    ...k,
  });
  await db
    .insert(s.syncChanges)
    .values({ userId, entityType: 'entry', entityId: entryId, op: 'upsert' });
  await db.insert(s.idempotencyKeys).values({
    userId,
    key: randomUUID(),
    requestHash: 'hash',
    responseStatus: 200,
  });
  await db.insert(s.exports).values({ userId });

  return userId;
}
