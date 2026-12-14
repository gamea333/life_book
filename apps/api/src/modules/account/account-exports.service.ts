import { appendOutboxEvent, schema, type Transaction } from '@lifebook/db';
import { AppError, type ExportResponse } from '@lifebook/shared';
import { desc, eq } from 'drizzle-orm';
import type { RequestMeta } from '../auth/auth.service';

const { auditLog, exports } = schema;
type ExportRow = typeof exports.$inferSelect;

/** Exports listed in settings: the latest few, newest first. */
const LISTED_EXPORTS = 5;

export function toExportResponse(row: ExportRow): ExportResponse {
  return {
    id: row.id,
    status: row.status,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}

/**
 * PRIV-2: queues an export of everything in the account. While one is being built, asking again
 * returns it instead of starting another (scenario P5). Must run inside withUser(userId).
 */
export async function requestExport(
  tx: Transaction,
  userId: string,
  meta: RequestMeta,
): Promise<ExportResponse> {
  const [created] = await tx
    .insert(exports)
    .values({ userId })
    .onConflictDoNothing({
      target: exports.userId,
      where: eq(exports.status, 'pending'),
    })
    .returning();
  if (!created) {
    const [pending] = await tx.select().from(exports).where(eq(exports.status, 'pending'));
    if (!pending) throw new AppError('INTERNAL', 'Export state changed; try again');
    return toExportResponse(pending);
  }
  await appendOutboxEvent(tx, { type: 'account.export_requested', userId, exportId: created.id });
  await tx.insert(auditLog).values({
    userId,
    actor: 'user',
    action: 'export_requested',
    targetType: 'export',
    targetId: created.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return toExportResponse(created);
}

export async function listExports(tx: Transaction): Promise<ExportResponse[]> {
  const rows = await tx
    .select()
    .from(exports)
    .orderBy(desc(exports.createdAt))
    .limit(LISTED_EXPORTS);
  return rows.map(toExportResponse);
}

export async function getExport(tx: Transaction, id: string): Promise<ExportRow> {
  const [row] = await tx.select().from(exports).where(eq(exports.id, id));
  if (!row) throw new AppError('NOT_FOUND', 'Export not found');
  return row;
}

/** An export that can be downloaded now: ready and inside its 24 hours. */
export async function requireDownloadableExport(
  tx: Transaction,
  id: string,
  now = new Date(),
): Promise<ExportRow & { storageKey: string }> {
  const row = await getExport(tx, id);
  if (row.status === 'expired' || (row.expiresAt && row.expiresAt <= now)) {
    throw new AppError('NOT_FOUND', 'This export has expired; request a new one');
  }
  if (row.status !== 'ready' || !row.storageKey) {
    throw new AppError('NOT_FOUND', 'This export is not ready');
  }
  return { ...row, storageKey: row.storageKey };
}
