import type { UploadEntryType } from '@lifebook/shared';
import { clear, createStore, del, set, values, type UseStore } from 'idb-keyval';

/**
 * A voice, video or photo file waiting to reach the server, kept in IndexedDB with its entry details so
 * an upload resumes after a reload or a crash. Removed once the server has the file, and cleared
 * on sign-out.
 */
export interface StoredUpload {
  userId: string;
  entryId: string;
  diaryId: string;
  entryDate: string;
  type: UploadEntryType;
  recordedAt: string;
  tzOffsetMinutes: number;
  /** Shown in the upload tray, e.g. "Voice note · 1:24" or the file name. */
  label: string;
  mime: string;
  durationSeconds: number | undefined;
  /** The words that go with a photo. */
  caption?: string | undefined;
  file: Blob;
  createdAt: string;
}

let store: UseStore | undefined;
const uploadStore = () => (store ??= createStore('lifebook-uploads', 'pending-uploads'));

export const saveStoredUpload = (upload: StoredUpload) =>
  set(upload.entryId, upload, uploadStore());
export const deleteStoredUpload = (entryId: string) => del(entryId, uploadStore());
export const clearStoredUploads = () => clear(uploadStore());

export async function storedUploadsOf(userId: string): Promise<StoredUpload[]> {
  const all = await values<StoredUpload>(uploadStore());
  return all
    .filter((u) => u.userId === userId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
