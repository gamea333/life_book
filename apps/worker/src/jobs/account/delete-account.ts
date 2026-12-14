import { usersBeingDeleted } from '@lifebook/db';
import type { AccountJobData } from '@lifebook/jobs';
import type { ObjectStore } from '@lifebook/storage';
import {
  AccountJobProcessor,
  type JobOutcome,
  type ProcessorDeps,
} from '../../runtime/job-processor';
import { purgeAccount } from './purge-account';

/** `delete_account`: removes a deleted account's rows and files (PRIV-3). */
export class DeleteAccountProcessor extends AccountJobProcessor {
  readonly name = 'delete_account';

  constructor(
    deps: ProcessorDeps,
    private readonly store: ObjectStore,
  ) {
    super(deps);
  }

  protected async handle({ userId }: AccountJobData): Promise<JobOutcome> {
    const result = await purgeAccount(this.deps.db, this.store, userId);
    return result.purged ? 'completed' : 'skipped';
  }
}

/**
 * Safety net for deletions whose job was lost or ran out of retries, run by the daily purge:
 * every account still `deleting` is purged. Returns how many were.
 */
export async function purgeDeletingAccounts(
  deps: ProcessorDeps,
  store: ObjectStore,
  batchSize = 50,
): Promise<number> {
  let purged = 0;
  for (const userId of await usersBeingDeleted(deps.db, batchSize)) {
    try {
      if ((await purgeAccount(deps.db, store, userId)).purged) purged++;
    } catch (err) {
      deps.logger.warn({ err, userId }, 'account purge failed; will retry');
    }
  }
  return purged;
}
