import { randomUUID } from 'node:crypto';
import type { EntryStatus } from '@lifebook/shared';
import type { Database } from '../client';
import { diaries, entries, users } from '../schema';

const CIPHERTEXT = Buffer.from('not-real-ciphertext');

export interface TestEntry {
  userId: string;
  diaryId: string;
  entryId: string;
}

/**
 * Inserts a user, a diary and one voice or video entry in `status`. Needs a connection that bypasses RLS
 * (the owner); pass `userId` to add the entry to an existing user.
 */
export async function insertTestEntry(
  db: Database,
  {
    status = 'UPLOADED',
    userId,
    type = 'audio',
    aiEnabled = true,
  }: {
    status?: EntryStatus;
    userId?: string;
    type?: 'audio' | 'video' | 'image';
    aiEnabled?: boolean;
  } = {},
): Promise<TestEntry> {
  let ownerId = userId;
  if (!ownerId) {
    const [user] = await db
      .insert(users)
      .values({ email: `${randomUUID()}@test.dev`, displayName: 'Test User' })
      .returning({ id: users.id });
    ownerId = user?.id;
  }
  if (!ownerId) throw new Error('could not create test user');
  const [diary] = await db
    .insert(diaries)
    .values({ userId: ownerId, nameEnc: CIPHERTEXT, keyVersion: 1, aiEnabled })
    .returning({ id: diaries.id });
  if (!diary) throw new Error('could not create test diary');
  const [entry] = await db
    .insert(entries)
    .values({
      userId: ownerId,
      diaryId: diary.id,
      type,
      status,
      entryDate: '2026-12-01',
      recordedAt: new Date(),
      tzOffsetMinutes: 0,
      keyVersion: 1,
    })
    .returning({ id: entries.id });
  if (!entry) throw new Error('could not create test entry');
  return { userId: ownerId, diaryId: diary.id, entryId: entry.id };
}
