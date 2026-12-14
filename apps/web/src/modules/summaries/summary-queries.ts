import { isApiError } from '@lifebook/api-client';
import type { DayPageResponse, RegenerateSummaryRequest, SummaryResponse } from '@lifebook/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { quotaKey } from '../entries/entry-queries';
import { pageKeys } from '../pages/page-queries';

export const summaryKeys = {
  diary: (diaryId: string) => ['summaries', diaryId] as const,
  weeks: (diaryId: string, from: string, to: string) =>
    ['summaries', diaryId, 'week', from, to] as const,
};

export function useWeeklySummaries(diaryId: string, from: string, to: string) {
  return useQuery({
    queryKey: summaryKeys.weeks(diaryId, from, to),
    queryFn: async () => (await api.summaries.list({ diaryId, period: 'week', from, to })).items,
  });
}

/** A plain-language reason a regenerate request was refused. */
export function regenerateError(error: unknown): string {
  if (isApiError(error, 'AI_QUOTA_EXCEEDED')) return 'No rewrites left today. Try again tomorrow.';
  if (isApiError(error, 'VALIDATION_FAILED')) {
    return 'Nothing to summarise yet: entries need to be analysed first.';
  }
  if (isApiError(error, 'AI_CONSENT_REQUIRED')) return 'AI is off for this diary.';
  if (isApiError(error, 'DIARY_LOCKED')) return 'This diary is locked.';
  return 'Couldn’t start the summary. Try again.';
}

/**
 * Rebuilds one summary now (AI-7), charged against the daily allowance. The summary shows as
 * being rewritten until the `summary.ready` live event brings the new one.
 */
export function useRegenerateSummary() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RegenerateSummaryRequest) => api.summaries.regenerate(body),
    onSuccess: (_result, body) => {
      if (body.period === 'day') {
        queryClient.setQueryData<DayPageResponse>(
          pageKeys.day(body.diaryId, body.periodStart),
          (page) => (page?.summary ? { ...page, summary: { ...page.summary, stale: true } } : page),
        );
      } else {
        queryClient.setQueriesData<SummaryResponse[]>(
          { queryKey: summaryKeys.diary(body.diaryId) },
          (items) =>
            items?.map((s) => (s.periodStart === body.periodStart ? { ...s, stale: true } : s)),
        );
      }
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: quotaKey });
    },
  });
}

const MOOD_STEPS: [number, string][] = [
  [1.5, 'very good'],
  [0.5, 'good'],
  [-0.5, 'neutral'],
  [-1.5, 'low'],
];

/** An average mood score (-2 … 2) in words. */
export function moodWord(average: number): string {
  return MOOD_STEPS.find(([floor]) => average >= floor)?.[1] ?? 'very low';
}

export const MOOD_TREND_TEXT = {
  up: 'Mood rose through the week',
  down: 'Mood dipped through the week',
  steady: 'Mood held steady',
} as const;
