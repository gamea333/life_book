import { APP_TZ_OFFSET_MINUTES, dateInIndia } from '../pages/local-dates';
import { uploadManager, type NewUpload } from './upload-manager';

/** A recording, photo or chosen file, before it belongs to a page. */
export type QueuedFile = Pick<
  NewUpload,
  'type' | 'label' | 'file' | 'mime' | 'durationSeconds' | 'caption'
> & { recordedAt: Date };

/**
 * Saves a file as a new entry: kept on this device at once, then uploaded in the background. It
 * goes on the page of the day it was captured unless `entryDate` names another.
 */
export async function queueEntry(
  diaryId: string,
  { recordedAt, ...file }: QueuedFile,
  entryDate = dateInIndia(recordedAt),
): Promise<void> {
  await uploadManager.add({
    ...file,
    entryId: crypto.randomUUID(),
    diaryId,
    entryDate,
    recordedAt: recordedAt.toISOString(),
    tzOffsetMinutes: APP_TZ_OFFSET_MINUTES,
  });
}
