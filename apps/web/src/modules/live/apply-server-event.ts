import type { DayPageResponse, ServerEvent } from '@lifebook/shared';
import type { QueryClient } from '@tanstack/react-query';
import { entryKeys } from '../entries/entry-queries';

/** Statuses after which an entry's transcript, media or insight may have changed. */
const REFRESH_DETAIL_AT = new Set(['ANALYZING', 'EMBEDDING', 'READY', 'FAILED', 'TRANSCRIBING']);

/**
 * Brings cached data up to date with one live event. Events carry ids and statuses only, so a
 * status lands in the cached day page directly and anything with content is refetched.
 */
export function applyServerEvent(queryClient: QueryClient, event: ServerEvent): void {
  switch (event.type) {
    case 'entry.status_changed': {
      const dayPages = { queryKey: ['pages', event.diaryId, 'day'] };
      const found = queryClient
        .getQueriesData<DayPageResponse>(dayPages)
        .some(([, page]) => page?.entries.some((e) => e.id === event.entryId));
      queryClient.setQueriesData<DayPageResponse>(dayPages, (page) => {
        if (!page?.entries.some((e) => e.id === event.entryId)) return page;
        return {
          ...page,
          entries: page.entries.map((e) =>
            e.id === event.entryId
              ? { ...e, status: event.status, failureCode: event.failureCode }
              : e,
          ),
        };
      });
      // An entry this device has not seen yet (recorded elsewhere): fetch its page.
      if (!found) void queryClient.invalidateQueries({ queryKey: ['pages', event.diaryId] });
      if (REFRESH_DETAIL_AT.has(event.status)) {
        void queryClient.invalidateQueries({ queryKey: entryKeys.all(event.entryId) });
      }
      // A finished entry makes its day's summary stale and may add the day to the calendar.
      if (event.status === 'READY') {
        void queryClient.invalidateQueries({ queryKey: ['pages', event.diaryId] });
      }
      return;
    }
    case 'export.ready':
      void queryClient.invalidateQueries({ queryKey: ['account', 'exports'] });
      return;
    case 'summary.ready':
      void queryClient.invalidateQueries({ queryKey: ['summaries', event.diaryId] });
      void queryClient.invalidateQueries({ queryKey: ['pages', event.diaryId] });
      return;
  }
}
