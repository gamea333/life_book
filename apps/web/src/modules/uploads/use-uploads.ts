import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { pageKeys } from '../pages/page-queries';
import { uploadManager, type UploadView } from './upload-manager';

const NONE: UploadView[] = [];

/** Every upload in progress on this device. */
export function useUploads(): UploadView[] {
  return useSyncExternalStore(uploadManager.subscribe, uploadManager.getSnapshot, () => NONE);
}

/**
 * Resumes the user's unfinished uploads and refreshes a day page when an upload adds or
 * finishes one of its entries. Mounted once, in the signed-in shell.
 */
export function useUploadSync(userId: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    void uploadManager.resume(userId);
  }, [userId]);

  useEffect(
    () =>
      uploadManager.onEntryChanged(({ diaryId, entryDate }) => {
        void queryClient.invalidateQueries({ queryKey: pageKeys.day(diaryId, entryDate) });
        void queryClient.invalidateQueries({ queryKey: [...pageKeys.diary(diaryId), 'range'] });
      }),
    [queryClient],
  );
}
