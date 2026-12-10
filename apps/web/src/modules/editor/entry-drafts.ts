import type { EntryResponse, TiptapDoc } from '@lifebook/shared';
import { clear, createStore, del, get, set, values, type UseStore } from 'idb-keyval';

/**
 * Unsaved text kept on this device (IndexedDB) until the server confirms it, so writing survives
 * reloads, crashes and being offline. Cleared on sign-out.
 */
export interface EntryDraft {
  entryId: string;
  diaryId: string;
  entryDate: string;
  content: TiptapDoc;
  /** The server version this draft is based on; undefined for an entry not yet saved. */
  baseVersion: number | undefined;
  recordedAt: string;
  tzOffsetMinutes: number;
  updatedAt: string;
}

let store: UseStore | undefined;
const draftStore = () => (store ??= createStore('lifebook-drafts', 'entry-drafts'));

export const readDraft = (entryId: string) => get<EntryDraft>(entryId, draftStore());
export const writeDraft = (draft: EntryDraft) => set(draft.entryId, draft, draftStore());
export const deleteDraft = (entryId: string) => del(entryId, draftStore());
export const clearDrafts = () => clear(draftStore());

export async function draftsForPage(diaryId: string, entryDate: string): Promise<EntryDraft[]> {
  const all = await values<EntryDraft>(draftStore());
  return all
    .filter((d) => d.diaryId === diaryId && d.entryDate === entryDate)
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
}

export type DraftDecision = 'none' | 'discard' | 'restore' | 'conflict';

/**
 * What to do with a local draft when its entry loads: restore it if it builds on what the server
 * has, discard it if the server already has the same text, otherwise ask the user.
 */
export function resolveDraft(
  draft: EntryDraft | undefined,
  server: Pick<EntryResponse, 'version' | 'content'> | null,
): DraftDecision {
  if (!draft) return 'none';
  if (!server) return 'restore';
  if (JSON.stringify(draft.content) === JSON.stringify(server.content)) return 'discard';
  return draft.baseVersion === server.version ? 'restore' : 'conflict';
}
