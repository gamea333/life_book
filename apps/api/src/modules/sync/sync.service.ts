import type { UserCipher } from '@lifebook/crypto';
import {
  schema,
  settleSyncFeed,
  withUser,
  type Database,
  type SyncEntityType,
  type Transaction,
} from '@lifebook/db';
import type { SyncItem, SyncQuery, SyncResponse } from '@lifebook/shared';
import { and, asc, eq, gt, inArray, isNotNull, isNull, max, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { toDiaryResponse } from '../diaries/diaries.service';
import { toEntryResponse } from '../entries/entries.service';
import { toSummaryResponse } from '../summaries/summaries.service';
import {
  decodeCursor,
  encodeCursor,
  SNAPSHOT_STAGES,
  type SnapshotStage,
  type SyncCursor,
} from './sync-cursor';

const { diaries, entries, summaries, syncChanges } = schema;

/** Live rows of one kind, by id: not deleted, nor inside a deleted diary. */
async function load(
  tx: Transaction,
  cipher: UserCipher,
  kind: SyncEntityType,
  where: (id: PgColumn) => SQL | undefined,
  limit: number,
): Promise<{ id: string; item: SyncItem }[]> {
  switch (kind) {
    case 'diary': {
      const rows = await tx
        .select()
        .from(diaries)
        .where(and(where(diaries.id), isNull(diaries.deletedAt)))
        .orderBy(asc(diaries.id))
        .limit(limit);
      return rows.map((row) => ({
        id: row.id,
        item: { kind, diary: toDiaryResponse(row, cipher) },
      }));
    }
    case 'entry': {
      const rows = await tx
        .select({ entry: entries })
        .from(entries)
        .innerJoin(diaries, and(eq(diaries.id, entries.diaryId), isNull(diaries.deletedAt)))
        .where(and(where(entries.id), isNull(entries.deletedAt)))
        .orderBy(asc(entries.id))
        .limit(limit);
      return rows.map(({ entry }) => ({
        id: entry.id,
        item: { kind, entry: toEntryResponse(entry, cipher) },
      }));
    }
    case 'summary': {
      const rows = await tx
        .select({ summary: summaries })
        .from(summaries)
        .innerJoin(diaries, and(eq(diaries.id, summaries.diaryId), isNull(diaries.deletedAt)))
        .where(and(where(summaries.id), isNotNull(summaries.contentEnc)))
        .orderBy(asc(summaries.id))
        .limit(limit);
      return rows.map(({ summary }) => ({
        id: summary.id,
        item: { kind, summary: toSummaryResponse(summary, cipher) },
      }));
    }
  }
}

/** The end of the feed, with nothing before it still being written. */
async function startSnapshot(db: Database, userId: string, now: Date): Promise<SyncCursor> {
  const change = await withUser(db, userId, async (tx) => {
    await settleSyncFeed(tx, userId);
    const [last] = await tx.select({ id: max(syncChanges.id) }).from(syncChanges);
    return last?.id ?? 0;
  });
  return { mode: 'snapshot', change, at: now.getTime(), stage: 'diary', after: null };
}

async function snapshotPage(
  tx: Transaction,
  cipher: UserCipher,
  cursor: Extract<SyncCursor, { mode: 'snapshot' }>,
  limit: number,
): Promise<SyncResponse> {
  const items: SyncItem[] = [];
  let stage: SnapshotStage | undefined = cursor.stage;
  let after = cursor.after;
  while (stage) {
    const from = after;
    const room = limit - items.length;
    const rows = await load(tx, cipher, stage, (id) => (from ? gt(id, from) : undefined), room);
    items.push(...rows.map((row) => row.item));
    if (rows.length === room) {
      const next = { ...cursor, stage, after: rows.at(-1)?.id ?? from };
      return { items, cursor: encodeCursor(next), hasMore: true };
    }
    stage = SNAPSHOT_STAGES[SNAPSHOT_STAGES.indexOf(stage) + 1];
    after = null;
  }
  // Whatever changed since the snapshot started comes next, from the feed.
  const { change, at } = cursor;
  return { items, cursor: encodeCursor({ mode: 'changes', change, at }), hasMore: true };
}

async function changesPage(
  db: Database,
  cipher: UserCipher,
  userId: string,
  since: number,
  limit: number,
  now: Date,
): Promise<SyncResponse> {
  // Its own short transaction: it holds the user's writers back while it reads.
  const changes = await withUser(db, userId, async (tx) => {
    await settleSyncFeed(tx, userId);
    return tx
      .select()
      .from(syncChanges)
      .where(gt(syncChanges.id, since))
      .orderBy(asc(syncChanges.id))
      .limit(limit);
  });

  // Several changes to one thing are sent once, as it is now, in the place of the last one.
  const latest = new Map<string, SyncEntityType>();
  for (const { entityId, entityType } of changes) {
    latest.delete(entityId);
    latest.set(entityId, entityType as SyncEntityType);
  }
  const found = new Map<string, SyncItem>();
  await withUser(db, userId, async (tx) => {
    for (const kind of SNAPSHOT_STAGES) {
      const ids = [...latest].filter(([, type]) => type === kind).map(([id]) => id);
      if (ids.length === 0) continue;
      const rows = await load(tx, cipher, kind, (id) => inArray(id, ids), ids.length);
      for (const { id, item } of rows) found.set(id, item);
    }
  });
  const items = [...latest].map(
    ([id, entity]): SyncItem => found.get(id) ?? { kind: 'deleted', entity, id },
  );
  const cursor = encodeCursor({
    mode: 'changes',
    change: changes.at(-1)?.id ?? since,
    at: now.getTime(),
  });
  return { items, cursor, hasMore: changes.length === limit };
}

/**
 * What an offline client needs to catch up (docs/SPEC.md Section 17): everything on the first
 * sync, then only what changed after its cursor, with deletions.
 */
export async function sync(
  db: Database,
  cipher: UserCipher,
  userId: string,
  query: SyncQuery,
  now: Date,
): Promise<SyncResponse> {
  const cursor = query.cursor
    ? decodeCursor(query.cursor, now)
    : await startSnapshot(db, userId, now);
  if (cursor.mode === 'snapshot') {
    return withUser(db, userId, (tx) => snapshotPage(tx, cipher, cursor, query.limit));
  }
  return changesPage(db, cipher, userId, cursor.change, query.limit, now);
}
