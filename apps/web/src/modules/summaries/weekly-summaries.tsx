'use client';

import { addDays, weekStartOf, type SummaryResponse } from '@lifebook/shared';
import { ArrowLeftIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDiaries } from '../diaries/diary-queries';
import { todayInIndia } from '../pages/local-dates';
import { RegenerateButton } from './regenerate-button';
import { MOOD_TREND_TEXT, moodWord, useWeeklySummaries } from './summary-queries';

/** Weeks shown at first, and added by "Earlier weeks" (the API serves up to a year at once). */
const WEEKS_PER_PAGE = 12;
const MAX_WEEKS = 52;

const rangeFormat = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const weekLabel = (start: string) =>
  rangeFormat.formatRange(
    new Date(`${start}T00:00:00Z`),
    new Date(`${addDays(start, 6)}T00:00:00Z`),
  );

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="grid gap-1">
      <h4 className="text-muted-foreground text-xs font-medium">{title}</h4>
      <ul className="list-disc pl-5 text-sm">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function WeekCard({
  diaryId,
  weekStart,
  thisWeek,
  summary,
}: {
  diaryId: string;
  weekStart: string;
  thisWeek: string;
  summary: SummaryResponse | undefined;
}) {
  const content = summary?.content?.period === 'week' ? summary.content : null;
  const [requested, setRequested] = useState(false);
  const request = { diaryId, period: 'week' as const, periodStart: weekStart };

  return (
    <article
      aria-label={`Week of ${weekLabel(weekStart)}`}
      className="bg-card grid gap-3 rounded-xl border p-4"
    >
      <h3 className="font-medium">{weekLabel(weekStart)}</h3>
      {content ? (
        <>
          <p className="text-sm leading-relaxed">{content.summary}</p>
          {content.themes.length > 0 && (
            <ul aria-label="Themes" className="flex flex-wrap gap-1">
              {content.themes.map((theme) => (
                <li key={theme} className="bg-secondary rounded-full px-2 py-0.5 text-xs">
                  {theme}
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <List title="Wins" items={content.wins} />
            <List title="Struggles" items={content.struggles} />
          </div>
          {(content.mood !== null || content.moodTrend) && (
            <p className="text-muted-foreground text-xs">
              {content.mood !== null && `Mood: ${moodWord(content.mood)}`}
              {content.mood !== null && content.moodTrend && ' · '}
              {content.moodTrend && MOOD_TREND_TEXT[content.moodTrend]}
            </p>
          )}
        </>
      ) : (
        <p className="text-muted-foreground text-sm">
          {requested || summary
            ? 'Being written… It appears here when it’s ready.'
            : weekStart === thisWeek
              ? 'This week is still going. Its summary is written early next Monday.'
              : 'Not written yet. Weekly summaries are written early on Monday.'}
        </p>
      )}
      {summary?.stale && content && (
        <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-400">
          {requested ? 'Being rewritten…' : 'Out of date: entries changed since this was written.'}
        </p>
      )}
      {(!content || summary?.stale) && !requested && (
        <RegenerateButton
          request={request}
          label={content ? 'Rewrite now' : 'Summarise now'}
          onQueued={() => {
            setRequested(true);
          }}
        />
      )}
    </article>
  );
}

/** A diary's weekly summaries (AI-3), newest first. */
export function WeeklySummaries({ diaryId }: { diaryId: string }) {
  const thisWeek = weekStartOf(todayInIndia());
  const [weeks, setWeeks] = useState(WEEKS_PER_PAGE);
  const from = addDays(thisWeek, -7 * (weeks - 1));
  const summaries = useWeeklySummaries(diaryId, from, addDays(thisWeek, 6));
  const diaries = useDiaries();
  const diary = diaries.data?.find((d) => d.id === diaryId);

  useEffect(() => {
    if (diary) document.title = `Weekly summaries · ${diary.name} · Lifebook`;
  }, [diary]);

  const byWeek = new Map(summaries.data?.map((s) => [s.periodStart, s]));
  const lastWeek = addDays(thisWeek, -7);
  // Weeks with a summary, newest first, plus this week and last even without one so they can be
  // asked for.
  const shown = Array.from({ length: weeks }, (_, i) => addDays(thisWeek, -7 * i)).filter(
    (week) => byWeek.has(week) || week === thisWeek || week === lastWeek,
  );

  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <header className="grid gap-1">
        <Link
          href={`/diaries/${diaryId}`}
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm underline-offset-4 hover:underline"
        >
          <ArrowLeftIcon className="size-4" aria-hidden /> {diary?.name ?? 'Diary'}
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Weekly summaries</h1>
      </header>
      {summaries.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : summaries.isError ? (
        <p role="alert" className="text-destructive text-sm">
          Weekly summaries couldn’t be loaded.
        </p>
      ) : (
        <>
          {shown.map((week) => (
            <WeekCard
              key={`${week}-${byWeek.get(week)?.generatedAt ?? 'none'}`}
              diaryId={diaryId}
              weekStart={week}
              thisWeek={thisWeek}
              summary={byWeek.get(week)}
            />
          ))}
          {weeks < MAX_WEEKS && (
            <Button
              variant="outline"
              className="justify-self-center"
              onClick={() => {
                setWeeks((n) => Math.min(MAX_WEEKS, n + WEEKS_PER_PAGE));
              }}
            >
              Earlier weeks
            </Button>
          )}
        </>
      )}
    </div>
  );
}
