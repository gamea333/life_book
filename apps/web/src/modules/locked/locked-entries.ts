'use client';

import type { EntryResponse } from '@lifebook/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { EntryStore } from '../editor/use-entry-autosave';
import { openEntry, sealEntry } from './locked-crypto';

/** Saves entries of a locked diary sealed with its key, and keeps no plaintext drafts. */
export function lockedEntryStore(key: Uint8Array): EntryStore {
  return {
    async save(entryId, { diaryId, entryDate, recordedAt, tzOffsetMinutes, content, version }) {
      const lockedContent = await sealEntry(key, entryId, { title: null, content });
      // The page cache keeps only the sealed copy; plaintext lives in the opened-entries query.
      return api.entries.putLocked(entryId, {
        diaryId,
        entryDate,
        recordedAt,
        tzOffsetMinutes,
        lockedContent,
        ...(version === undefined ? {} : { version }),
      });
    },
    load: async (entryId) => openEntry(key, await api.entries.get(entryId)),
    drafts: false,
  };
}

/**
 * A page's entries with locked ones opened on this device. The plaintext stays in memory and is
 * dropped as soon as nothing shows it.
 */
export function useOpenedEntries(
  diaryId: string,
  entries: EntryResponse[] | undefined,
  key: Uint8Array | undefined,
) {
  return useQuery({
    queryKey: ['locked-open', diaryId, entries?.map((e) => `${e.id}:${String(e.version)}`)],
    queryFn: () =>
      Promise.all((entries ?? []).map((e) => (key ? openEntry(key, e) : Promise.resolve(e)))),
    enabled: entries !== undefined && key !== undefined,
    // While a newly saved version is opened, keep showing this page's entries so editors stay
    // mounted; never carry over another page's.
    placeholderData: (previous) =>
      previous?.every((p) => entries?.some((e) => e.id === p.id)) ? previous : undefined,
    staleTime: Infinity,
    gcTime: 0,
  });
}
