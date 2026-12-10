import type { KeyService, LoadUserKey, StoredUserKey } from '@lifebook/crypto';
import { asc, eq, gt, ne } from 'drizzle-orm';
import type { Database } from './client';
import { userKeys } from './schema';
import { withUser } from './with-user';

/** KeyService loader: reads one user's wrapped DEK through RLS (app role). */
export function createUserKeyLoader(db: Database): LoadUserKey {
  return (userId) =>
    withUser(db, userId, async (tx) => {
      const [row] = await tx
        .select({
          wrappedDek: userKeys.wrappedDek,
          kekVersion: userKeys.kekVersion,
          dekVersion: userKeys.dekVersion,
        })
        .from(userKeys)
        .where(eq(userKeys.userId, userId));
      return row ?? null;
    });
}

/**
 * KEK rotation: re-wraps every DEK not yet on the current KEK, in batches (docs/SPEC.md Section 14.8).
 * Cross-user admin operation: must run with the owner connection (DATABASE_OWNER_URL). Resumable.
 * Returns the number of keys re-wrapped.
 */
export async function rewrapAllUserKeys(
  ownerDb: Database,
  keyService: Pick<KeyService, 'rewrap'>,
  currentKekVersion: number,
  batchSize = 500,
): Promise<number> {
  let rewrapped = 0;
  let after = '00000000-0000-0000-0000-000000000000';

  for (;;) {
    const batch = await ownerDb
      .select()
      .from(userKeys)
      .where(gt(userKeys.userId, after))
      .orderBy(asc(userKeys.userId))
      .limit(batchSize);
    if (batch.length === 0) return rewrapped;

    await ownerDb.transaction(async (tx) => {
      for (const row of batch) {
        if (row.kekVersion === currentKekVersion) continue;
        const stored: StoredUserKey = row;
        const next = keyService.rewrap(row.userId, stored);
        await tx
          .update(userKeys)
          .set({ wrappedDek: next.wrappedDek, kekVersion: next.kekVersion, rotatedAt: new Date() })
          .where(eq(userKeys.userId, row.userId));
        rewrapped++;
      }
    });
    after = batch.at(-1)?.userId ?? after;
  }
}

/** Count of DEKs still wrapped by an old KEK (rotation is complete when this is 0). */
export async function countKeysNotOnKek(ownerDb: Database, kekVersion: number): Promise<number> {
  return ownerDb.$count(userKeys, ne(userKeys.kekVersion, kekVersion));
}
