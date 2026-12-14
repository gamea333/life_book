import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEncryptStream, UserCipher, type KeyService } from '@lifebook/crypto';
import { appendOutboxEvent, schema, withUser } from '@lifebook/db';
import type { AccountJobData } from '@lifebook/jobs';
import { storageKeys, type ObjectStore } from '@lifebook/storage';
import { eq } from 'drizzle-orm';
import { withTempDir } from '../../media/temp-dir';
import type { JobError } from '../../runtime/job-errors';
import {
  AccountJobProcessor,
  type JobOutcome,
  type ProcessorDeps,
} from '../../runtime/job-processor';
import { writeExportArchive } from './export-archive';
import { readExportContents } from './export-contents';

const { auditLog, exports, users } = schema;

/** How long a finished export can be downloaded (PRIV-2). */
export const EXPORT_TTL_MS = 24 * 3_600_000;

export interface ExportAccountDeps {
  store: ObjectStore;
  keys: KeyService;
  /** Where the ZIP is built before it is encrypted into storage. */
  tempRoot?: string;
}

/**
 * `export_account` (PRIV-2): decrypts everything in the account into a ZIP, stores it encrypted
 * under `exports/` with the user's media key, and announces `export.ready`. A retried job
 * rebuilds the ZIP from scratch; one that finds the export no longer pending does nothing.
 */
export class ExportAccountProcessor extends AccountJobProcessor {
  readonly name = 'export_account';

  constructor(
    deps: ProcessorDeps,
    private readonly account: ExportAccountDeps,
  ) {
    super(deps);
  }

  protected async handle({ userId, exportId }: AccountJobData): Promise<JobOutcome> {
    if (!exportId) throw new Error('export_account needs an exportId');
    const asUser = <T>(fn: Parameters<typeof withUser<T>>[2]) => withUser(this.deps.db, userId, fn);

    const pending = await asUser(async (tx) => {
      const [row] = await tx
        .select({ status: exports.status, userStatus: users.status })
        .from(exports)
        .innerJoin(users, eq(users.id, exports.userId))
        .where(eq(exports.id, exportId));
      return row?.status === 'pending' && row.userStatus === 'active';
    });
    if (!pending) return 'skipped';

    const keys = await this.account.keys.getUserKeys(userId);
    const cipher = new UserCipher(userId, keys);
    const contents = await asUser((tx) => readExportContents(tx, cipher, userId));
    const storageKey = storageKeys.export(userId, exportId);
    const now = new Date();

    const sizeBytes = await withTempDir(this.account.tempRoot ?? tmpdir(), async (dir) => {
      const path = join(dir, 'export.zip');
      const size = await writeExportArchive(path, contents, {
        store: this.account.store,
        key: keys.media,
      });
      const encrypt = createEncryptStream({
        key: keys.media,
        assetId: exportId,
        plaintextSize: size,
      });
      await this.account.store.putStream(
        storageKey,
        createReadStream(path).pipe(encrypt),
        'application/octet-stream',
      );
      return size;
    });

    const stored = await asUser(async (tx) => {
      const [updated] = await tx
        .update(exports)
        .set({
          status: 'ready',
          storageKey,
          sizeBytes,
          completedAt: now,
          expiresAt: new Date(now.getTime() + EXPORT_TTL_MS),
        })
        .where(eq(exports.id, exportId))
        .returning({ id: exports.id });
      if (!updated) return false;
      await appendOutboxEvent(tx, { type: 'account.export_ready', userId, exportId });
      await tx.insert(auditLog).values({
        userId,
        actor: 'worker',
        action: 'export',
        targetType: 'export',
        targetId: exportId,
      });
      return true;
    });
    // The export row went away meanwhile (account deleted): do not leave the file behind.
    if (!stored) await this.account.store.deleteObject(storageKey);
    return 'completed';
  }

  protected override async onFinalFailure(
    { userId, exportId }: AccountJobData,
    _error: JobError,
  ): Promise<void> {
    if (!exportId) return;
    await withUser(this.deps.db, userId, (tx) =>
      tx
        .update(exports)
        .set({ status: 'failed', completedAt: new Date() })
        .where(eq(exports.id, exportId)),
    );
  }
}
