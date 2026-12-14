import type { DayPageResponse, EntryResponse } from '@lifebook/shared';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { api } from '@/lib/api';
import { draftsForPage } from '../editor/entry-drafts';

export const pageKeys = {
  diary: (diaryId: string) => ['pages', diaryId] as const,
  range: (diaryId: string, from: string, to: string) =>
    ['pages', diaryId, 'range', from, to] as const,
  day: (diaryId: string, date: string) => ['pages', diaryId, 'day', date] as const,
  drafts: (diaryId: string, date: string) => ['entry-drafts', diaryId, date] as const,
};

export function usePageRange(diaryId: string, from: string, to: string) {
  return useQuery({
    queryKey: pageKeys.range(diaryId, from, to),
    queryFn: async () => (await api.pages.list(diaryId, { from, to })).items,
  });
}

const dayPageQuery = (diaryId: string, date: string) => ({
  queryKey: pageKeys.day(diaryId, date),
  queryFn: () => api.pages.get(diaryId, date),
});

export function useDayPage(diaryId: string, date: string) {
  return useQuery(dayPageQuery(diaryId, date));
}

/** Unsaved local drafts for a day (IndexedDB), read once when the page opens. */
export function usePageDrafts(diaryId: string, date: string) {
  return useQuery({
    queryKey: pageKeys.drafts(diaryId, date),
    queryFn: () => draftsForPage(diaryId, date),
    staleTime: Infinity,
    gcTime: 0,
  });
}

export const prefetchDayPage = (queryClient: QueryClient, diaryId: string, date: string) =>
  queryClient.query({ ...dayPageQuery(diaryId, date), staleTime: 30_000 }).catch(() => undefined);

/** Put a just-saved entry into the cached day page so returning to it shows the latest text. */
export function useStoreSavedEntry(diaryId: string, date: string) {
  const queryClient = useQueryClient();
  return useCallback(
    (entry: EntryResponse) => {
      const key = pageKeys.day(diaryId, date);
      const created = !queryClient
        .getQueryData<DayPageResponse>(key)
        ?.entries.some((e) => e.id === entry.id);
      queryClient.setQueryData<DayPageResponse>(key, (page) => {
        if (!page) return page;
        const entries = created
          ? [...page.entries, entry].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))
          : page.entries.map((e) => (e.id === entry.id ? entry : e));
        // The server marks the day's summary stale with every change to its entries.
        const summary = page.summary && { ...page.summary, stale: true };
        return { ...page, entries, summary };
      });
      // A first entry adds the date to the calendar.
      if (created)
        void queryClient.invalidateQueries({ queryKey: [...pageKeys.diary(diaryId), 'range'] });
    },
    [queryClient, diaryId, date],
  );
}
