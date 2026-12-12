import { purgeDeleted } from '@lifebook/db';
import { SystemJobProcessor } from '../runtime/job-processor';

/** Daily hard-delete of diaries and entries past their 30-day restore window (DIA-3). */
export class PurgeDeletedProcessor extends SystemJobProcessor {
  readonly name = 'purge_deleted';

  protected async sweep() {
    return { ...(await purgeDeleted(this.deps.db)) };
  }
}
