import { appendOutboxEvent, recordSyncChange, schema, type Transaction } from '@lifebook/db';
import {
  AppError,
  DIARY_TEMPLATE_DEFAULTS,
  VersionConflictError,
  type DiaryResponse,
  type DiaryTemplate,
  type DiaryLock,
  type DiaryTheme,
  type LockDiaryRequest,
  type PatchDiaryRequest,
  type PutDiaryRequest,
} from '@lifebook/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { DIARY_FIELDS, type UserCipher } from '@lifebook/crypto';

const { diaries, entries } = schema;
type DiaryRow = typeof diaries.$inferSelect;

const NAME = DIARY_FIELDS.name;

/** The user-editable state of a diary. */
interface DiaryFields {
  name: string;
  template: DiaryTemplate;
  icon: string | null;
  color: string | null;
  theme: DiaryTheme;
  aiEnabled: boolean;
}

function lockOf(row: DiaryRow): DiaryLock | null {
  if (!row.locked || !row.lockSalt || !row.lockKdfParams || !row.lockVerifier) return null;
  return {
    algorithm: row.lockKdfParams.algorithm,
    salt: row.lockSalt.toString('base64'),
    opsLimit: row.lockKdfParams.opsLimit,
    memLimit: row.lockKdfParams.memLimit,
    verifier: row.lockVerifier.toString('base64'),
  };
}

export function toDiaryResponse(row: DiaryRow, cipher: UserCipher): DiaryResponse {
  return {
    id: row.id,
    name: cipher.decrypt(NAME, row.id, row.nameEnc, row.keyVersion),
    template: row.template,
    icon: row.icon,
    color: row.color,
    theme: row.theme,
    sortOrder: row.sortOrder,
    aiEnabled: row.aiEnabled,
    locked: row.locked,
    lock: lockOf(row),
    archived: row.archivedAt !== null,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** PUT is a full replacement: omitted presentation fields fall back to the template's defaults. */
function fieldsFromPut(body: PutDiaryRequest): DiaryFields {
  const defaults = DIARY_TEMPLATE_DEFAULTS[body.template];
  return {
    name: body.name,
    template: body.template,
    icon: body.icon === undefined ? defaults.icon : body.icon,
    color: body.color === undefined ? defaults.color : body.color,
    theme: body.theme ?? defaults.theme,
    aiEnabled: body.aiEnabled,
  };
}

function currentFields(row: DiaryRow, cipher: UserCipher): DiaryFields {
  const { name, template, icon, color, theme, aiEnabled } = toDiaryResponse(row, cipher);
  return { name, template, icon, color, theme, aiEnabled };
}

const canonicalTheme = (theme: DiaryTheme) =>
  JSON.stringify(Object.entries(theme).sort(([a], [b]) => a.localeCompare(b)));

function sameFields(a: DiaryFields, b: DiaryFields): boolean {
  return (
    a.name === b.name &&
    a.template === b.template &&
    a.icon === b.icon &&
    a.color === b.color &&
    a.aiEnabled === b.aiEnabled &&
    canonicalTheme(a.theme) === canonicalTheme(b.theme)
  );
}

async function lockDiary(tx: Transaction, id: string): Promise<DiaryRow | undefined> {
  const [row] = await tx.select().from(diaries).where(eq(diaries.id, id)).for('update');
  return row;
}

/** A diary the user can see (exists, theirs via RLS, not deleted), or 404. */
export async function requireDiary(tx: Transaction, id: string): Promise<DiaryRow> {
  const [row] = await tx
    .select()
    .from(diaries)
    .where(and(eq(diaries.id, id), isNull(diaries.deletedAt)));
  if (!row) throw new AppError('NOT_FOUND', 'Diary not found');
  return row;
}

async function requireDiaryForUpdate(tx: Transaction, id: string): Promise<DiaryRow> {
  const row = await lockDiary(tx, id);
  if (!row || row.deletedAt) throw new AppError('NOT_FOUND', 'Diary not found');
  return row;
}

/**
 * Applies new field values with optimistic concurrency. A write that changes nothing succeeds
 * whatever its version (so retries are idempotent); otherwise the version must match.
 */
async function applyFields(
  tx: Transaction,
  cipher: UserCipher,
  row: DiaryRow,
  next: DiaryFields,
  baseVersion: number | undefined,
): Promise<DiaryResponse> {
  if (sameFields(currentFields(row, cipher), next)) return toDiaryResponse(row, cipher);
  if (baseVersion !== row.version) throw new VersionConflictError(row.version);
  // A locked diary's content is unreadable to the server, so AI can never be turned on.
  if (row.locked && next.aiEnabled)
    throw new AppError('DIARY_LOCKED', 'AI is off in locked diaries');

  const [updated] = await tx
    .update(diaries)
    .set({
      nameEnc: cipher.encrypt(NAME, row.id, next.name),
      keyVersion: cipher.keyVersion,
      template: next.template,
      icon: next.icon,
      color: next.color,
      theme: next.theme,
      aiEnabled: next.aiEnabled,
      version: row.version + 1,
    })
    .where(eq(diaries.id, row.id))
    .returning();
  await recordSyncChange(tx, row.userId, 'diary', row.id, 'upsert');
  return toDiaryResponse(updated as DiaryRow, cipher);
}

export async function listDiaries(tx: Transaction, cipher: UserCipher): Promise<DiaryResponse[]> {
  const rows = await tx
    .select()
    .from(diaries)
    .where(isNull(diaries.deletedAt))
    .orderBy(asc(diaries.sortOrder), asc(diaries.createdAt));
  return rows.map((row) => toDiaryResponse(row, cipher));
}

/** Create-or-replace with a client id (DIA-1). Must run inside withUser(userId). */
export async function putDiary(
  tx: Transaction,
  cipher: UserCipher,
  userId: string,
  id: string,
  body: PutDiaryRequest,
): Promise<DiaryResponse> {
  const fields = fieldsFromPut(body);
  const [{ next }] = (await tx
    .select({ next: sql<number>`coalesce(max(${diaries.sortOrder}) + 1, 0)::int` })
    .from(diaries)
    .where(isNull(diaries.deletedAt))) as [{ next: number }];

  const [created] = await tx
    .insert(diaries)
    .values({
      id,
      userId,
      nameEnc: cipher.encrypt(NAME, id, fields.name),
      keyVersion: cipher.keyVersion,
      template: fields.template,
      icon: fields.icon,
      color: fields.color,
      theme: fields.theme,
      aiEnabled: fields.aiEnabled,
      sortOrder: next,
    })
    .onConflictDoNothing({ target: diaries.id })
    .returning();
  if (created) {
    await recordSyncChange(tx, userId, 'diary', id, 'upsert');
    return toDiaryResponse(created, cipher);
  }

  // The id exists: either ours (update) or, invisible through RLS, another user's (404).
  const row = await requireDiaryForUpdate(tx, id);
  return applyFields(tx, cipher, row, fields, body.version);
}

export async function patchDiary(
  tx: Transaction,
  cipher: UserCipher,
  id: string,
  { version, ...changes }: PatchDiaryRequest,
): Promise<DiaryResponse> {
  const row = await requireDiaryForUpdate(tx, id);
  const current = currentFields(row, cipher);
  const next: DiaryFields = {
    name: changes.name ?? current.name,
    template: changes.template ?? current.template,
    icon: changes.icon === undefined ? current.icon : changes.icon,
    color: changes.color === undefined ? current.color : changes.color,
    theme: changes.theme ?? current.theme,
    aiEnabled: changes.aiEnabled ?? current.aiEnabled,
  };
  return applyFields(tx, cipher, row, next, version);
}

/** Archive or unarchive (DIA-3, scenario D10). Idempotent. */
export async function setArchived(
  tx: Transaction,
  cipher: UserCipher,
  id: string,
  archived: boolean,
): Promise<DiaryResponse> {
  const row = await requireDiaryForUpdate(tx, id);
  if ((row.archivedAt !== null) === archived) return toDiaryResponse(row, cipher);

  const [updated] = await tx
    .update(diaries)
    .set({ archivedAt: archived ? new Date() : null, version: row.version + 1 })
    .where(eq(diaries.id, id))
    .returning();
  await recordSyncChange(tx, row.userId, 'diary', id, 'upsert');
  return toDiaryResponse(updated as DiaryRow, cipher);
}

/**
 * Soft delete (DIA-3): the diary and its entries disappear at once; purge_deleted removes them
 * after the retention period. Idempotent. Returns false if the diary never existed.
 */
export async function deleteDiary(tx: Transaction, id: string): Promise<boolean> {
  const row = await lockDiary(tx, id);
  if (!row) return false;
  if (row.deletedAt) return true;

  await tx
    .update(diaries)
    .set({ deletedAt: new Date(), version: row.version + 1 })
    .where(eq(diaries.id, id));
  await appendOutboxEvent(tx, { type: 'diary.deleted', diaryId: id, userId: row.userId });
  await recordSyncChange(tx, row.userId, 'diary', id, 'delete');
  return true;
}

/** Sets the display order of the listed diaries (DIA-3). */
export async function reorderDiaries(
  tx: Transaction,
  cipher: UserCipher,
  ids: string[],
): Promise<DiaryResponse[]> {
  const rows = await tx
    .select()
    .from(diaries)
    .where(and(inArray(diaries.id, ids), isNull(diaries.deletedAt)))
    .for('update');
  if (rows.length !== ids.length) throw new AppError('NOT_FOUND', 'Unknown diary in order');

  const byId = new Map(rows.map((row) => [row.id, row]));
  for (const [sortOrder, id] of ids.entries()) {
    const row = byId.get(id) as DiaryRow;
    if (row.sortOrder === sortOrder) continue;
    await tx
      .update(diaries)
      .set({ sortOrder, version: row.version + 1 })
      .where(eq(diaries.id, id));
    await recordSyncChange(tx, row.userId, 'diary', id, 'upsert');
  }
  return listDiaries(tx, cipher);
}

/**
 * Locks a diary with client-side encryption (docs/SPEC.md Section 14.7). One-way, and only for a
 * diary without entries: existing entries would need re-encrypting on the client. AI is turned
 * off for good. Repeating the same lock is a no-op.
 */
export async function lockDiaryWith(
  tx: Transaction,
  cipher: UserCipher,
  id: string,
  { version, ...lock }: LockDiaryRequest,
): Promise<DiaryResponse> {
  const row = await requireDiaryForUpdate(tx, id);
  if (row.locked) {
    const current = lockOf(row);
    if (current && JSON.stringify(current) === JSON.stringify({ ...current, ...lock })) {
      return toDiaryResponse(row, cipher);
    }
    throw new AppError('DIARY_LOCKED', 'This diary is already locked');
  }
  if (version !== row.version) throw new VersionConflictError(row.version);
  const [entry] = await tx
    .select({ id: entries.id })
    .from(entries)
    .where(and(eq(entries.diaryId, id), isNull(entries.deletedAt)))
    .limit(1);
  if (entry) {
    throw new AppError('VALIDATION_FAILED', 'Only a diary without entries can be locked');
  }

  const [updated] = await tx
    .update(diaries)
    .set({
      locked: true,
      aiEnabled: false,
      lockSalt: Buffer.from(lock.salt, 'base64'),
      lockKdfParams: {
        algorithm: lock.algorithm,
        opsLimit: lock.opsLimit,
        memLimit: lock.memLimit,
      },
      lockVerifier: Buffer.from(lock.verifier, 'base64'),
      version: row.version + 1,
    })
    .where(eq(diaries.id, id))
    .returning();
  await recordSyncChange(tx, row.userId, 'diary', id, 'upsert');
  return toDiaryResponse(updated as DiaryRow, cipher);
}
