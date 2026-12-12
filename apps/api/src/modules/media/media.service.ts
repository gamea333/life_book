import { schema, type Transaction } from '@lifebook/db';
import { AppError, type MediaAssetResponse, type MediaKind } from '@lifebook/shared';
import { and, asc, eq, isNull, ne } from 'drizzle-orm';

const { entries, mediaAssets } = schema;
export type MediaAssetRow = typeof mediaAssets.$inferSelect;

function toResponse(row: MediaAssetRow): MediaAssetResponse {
  return {
    id: row.id,
    entryId: row.entryId,
    // Raw uploads are filtered out by every query here.
    kind: row.kind as MediaKind,
    mime: row.mime,
    durationSeconds: row.durationSeconds,
    width: row.width,
    height: row.height,
  };
}

/** What a client can play or show for an entry, once processing has produced it. */
export async function listEntryMedia(
  tx: Transaction,
  entryId: string,
): Promise<MediaAssetResponse[]> {
  const [entry] = await tx
    .select({ id: entries.id })
    .from(entries)
    .where(and(eq(entries.id, entryId), isNull(entries.deletedAt)));
  if (!entry) throw new AppError('NOT_FOUND', 'Entry not found');
  const rows = await tx
    .select()
    .from(mediaAssets)
    .where(
      and(
        eq(mediaAssets.entryId, entryId),
        ne(mediaAssets.kind, 'original_inbox'),
        isNull(mediaAssets.deletedAt),
      ),
    )
    .orderBy(asc(mediaAssets.kind));
  return rows.map(toResponse);
}

/** A stored, encrypted file of a live entry, as the user sees it under RLS. */
export async function requirePlayableAsset(
  tx: Transaction,
  assetId: string,
): Promise<MediaAssetRow> {
  const [row] = await tx
    .select({ asset: mediaAssets })
    .from(mediaAssets)
    .innerJoin(entries, eq(entries.id, mediaAssets.entryId))
    .where(
      and(
        eq(mediaAssets.id, assetId),
        ne(mediaAssets.kind, 'original_inbox'),
        eq(mediaAssets.encrypted, true),
        isNull(mediaAssets.deletedAt),
        isNull(entries.deletedAt),
      ),
    );
  if (!row) throw new AppError('NOT_FOUND', 'Media not found');
  return row.asset;
}
