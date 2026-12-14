import { purgeDeleted } from '@lifebook/db';
import type { ObjectStore } from '@lifebook/storage';
import { SystemJobProcessor, type ProcessorDeps } from '../runtime/job-processor';
import { purgeDeletingAccounts } from './account/delete-account';

/**
 * Daily hard-delete of diaries and entries past their 30-day restore window (DIA-3), and of any
 * deleted account whose own `delete_account` job did not finish (PRIV-3).
 */
export class PurgeDeletedProcessor extends SystemJobProcessor {
  readonly name = 'purge_deleted';

  constructor(
    deps: ProcessorDeps,
    private readonly store: ObjectStore,
  ) {
    super(deps);
  }

  protected async sweep() {
    const accounts = await purgeDeletingAccounts(this.deps, this.store);
    return { ...(await purgeDeleted(this.deps.db)), accounts };
  }
}
