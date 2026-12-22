'use client';

import {
  BookOpenIcon,
  CalendarRangeIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LockIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/class-names';
import { useDiaries } from '../diaries/diary-queries';
import { LockDiaryDialog } from '../locked/lock-diary-dialog';
import {
  addMonths,
  formatLongDate,
  formatMonth,
  monthGrid,
  monthRange,
  todayInIndia,
} from './local-dates';
import { usePageRange } from './page-queries';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const entriesLabel = (count: number) => `${String(count)} ${count === 1 ? 'entry' : 'entries'}`;

/** A diary's calendar: which days have pages, month by month, and a list of them (ENT-12). */
export function DiaryTimeline({ diaryId }: { diaryId: string }) {
  const today = todayInIndia();
  const [month, setMonth] = useState(() => monthRange(today).from);
  const { from, to } = monthRange(month);
  const pages = usePageRange(diaryId, from, to);
  const diaries = useDiaries();
  const diary = diaries.data?.find((d) => d.id === diaryId);
  const counts = new Map(pages.data?.map((p) => [p.date, p.entryCount]));

  useEffect(() => {
    if (diary) document.title = `${diary.name} · Lifebook`;
  }, [diary]);

  if (diaries.isPending) return <Skeleton className="mx-auto h-96 max-w-3xl" />;
  if (!diary) {
    return (
      <div className="mx-auto grid max-w-3xl gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold">Diary not found</h1>
        <Button asChild variant="outline" className="justify-self-center">
          <Link href="/diaries">Back to diaries</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-3xl gap-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <span>
            {diary.icon ? `${diary.icon} ` : ''}
            {diary.name}
          </span>
          {diary.locked && (
            <span className="text-muted-foreground flex items-center gap-1 text-sm font-normal">
              <LockIcon className="size-4" aria-hidden /> Locked
            </span>
          )}
        </h1>
        <div className="flex flex-wrap gap-2">
          {!diary.locked && <LockDiaryDialog diary={diary} />}
          {diary.aiEnabled && (
            <Button asChild variant="outline">
              <Link href={`/diaries/${diaryId}/weekly`}>
                <CalendarRangeIcon /> Weekly summaries
              </Link>
            </Button>
          )}
          <Button asChild>
            <Link href={`/diaries/${diaryId}/${today}`}>
              <BookOpenIcon /> Today’s page
            </Link>
          </Button>
        </div>
      </header>

      <section aria-labelledby="calendar-month" className="bg-card rounded-xl border p-4">
        <div className="mb-3 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous month"
            onClick={() => {
              setMonth(addMonths(month, -1));
            }}
          >
            <ChevronLeftIcon />
          </Button>
          <h2 id="calendar-month" className="font-medium" aria-live="polite">
            {formatMonth(month)}
          </h2>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next month"
            onClick={() => {
              setMonth(addMonths(month, 1));
            }}
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <table className="w-full table-fixed border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              {WEEKDAYS.map((day) => (
                <th
                  key={day}
                  scope="col"
                  className="text-muted-foreground pb-1 text-xs font-medium"
                >
                  {day}
                </th>
              ))}
            </tr>
          </thead>
          <tbody aria-busy={pages.isPending}>
            {monthGrid(month).map((week) => (
              <tr key={week.find(Boolean)}>
                {week.map((day, i) => {
                  if (!day) return <td key={i} />;
                  const count = counts.get(day) ?? 0;
                  return (
                    <td key={day}>
                      <Link
                        href={`/diaries/${diaryId}/${day}`}
                        aria-label={`${formatLongDate(day)}${count ? `, ${entriesLabel(count)}` : ''}`}
                        aria-current={day === today ? 'date' : undefined}
                        className={cn(
                          'hover:bg-accent focus-visible:ring-ring flex h-12 flex-col items-center justify-center rounded-md outline-none focus-visible:ring-2',
                          day === today && 'ring-primary ring-1',
                          count > 0 && 'bg-primary/10 font-semibold',
                        )}
                      >
                        <span>{Number(day.slice(8))}</span>
                        {count > 0 && (
                          <span aria-hidden className="bg-primary mt-0.5 size-1.5 rounded-full" />
                        )}
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="timeline-heading" className="grid gap-2">
        <h2 id="timeline-heading" className="font-medium">
          Pages in {formatMonth(month)}
        </h2>
        {pages.isError ? (
          <p className="text-muted-foreground text-sm">
            Couldn’t load pages.{' '}
            <button className="underline" onClick={() => void pages.refetch()}>
              Try again
            </button>
          </p>
        ) : pages.data?.length === 0 ? (
          <p className="text-muted-foreground text-sm">No pages written this month.</p>
        ) : (
          <ol aria-label="Pages" className="grid gap-1">
            {[...(pages.data ?? [])].reverse().map((page) => (
              <li key={page.date}>
                <Link
                  href={`/diaries/${diaryId}/${page.date}`}
                  className="hover:bg-accent flex items-center justify-between rounded-md px-3 py-2"
                >
                  <span>{formatLongDate(page.date)}</span>
                  <span className="text-muted-foreground text-sm">
                    {entriesLabel(page.entryCount)}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
