'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { Editor } from '@tiptap/react';
import { ChevronLeftIcon, ChevronRightIcon, CalendarDaysIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useDiaries } from '../diaries/diary-queries';
import { EditorToolbar } from '../editor/editor-toolbar';
import { DayPage } from './day-page';
import { addDays, formatLongDate, isLocalDate, todayInIndia } from './local-dates';
import { PageFlip, type FlipDirection } from './page-flip';
import { prefetchDayPage } from './page-queries';

const ARROW_KEY_OWNERS =
  'input, textarea, select, audio, video, [contenteditable="true"], [role="slider"], [role="toolbar"], [role="menu"], [role="dialog"]';

const dayPath = (diaryId: string, date: string) => `/diaries/${diaryId}/${date}`;

/**
 * The day page with previous/next and jump-to-date (ENT-12).
 *
 * Moving between days updates the URL with history.pushState instead of a route change, so the
 * outgoing page stays mounted long enough to flip away; Next keeps usePathname in sync, which
 * also makes the browser's back and forward buttons turn pages.
 */
export function DayPageView({ diaryId, initialDate }: { diaryId: string; initialDate: string }) {
  const pathname = usePathname();
  const fromPath = pathname.split('/').at(-1) ?? '';
  const date = isLocalDate(fromPath) ? fromPath : initialDate;

  const [flip, setFlip] = useState<{ date: string; direction: FlipDirection }>({
    date,
    direction: 1,
  });
  if (flip.date !== date) setFlip({ date, direction: date > flip.date ? 1 : -1 });

  const diaries = useDiaries();
  const diary = diaries.data?.find((d) => d.id === diaryId);
  const queryClient = useQueryClient();
  const [activeEditor, setActiveEditor] = useState<Editor | null>(null);
  const today = todayInIndia();

  const go = useCallback(
    (next: string) => {
      if (!isLocalDate(next) || window.location.pathname === dayPath(diaryId, next)) return;
      setActiveEditor(null);
      window.history.pushState(null, '', dayPath(diaryId, next));
    },
    [diaryId],
  );

  // Counts from the address, which changes at once: a quick second press or click can come before
  // the new page is drawn, when `date` is still the old day.
  const turn = useCallback(
    (days: 1 | -1) => {
      const shown = window.location.pathname.split('/').at(-1) ?? '';
      go(addDays(isLocalDate(shown) ? shown : date, days));
    },
    [go, date],
  );

  // ← and → turn pages, except where those keys already move a cursor, a slider or a menu.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest(ARROW_KEY_OWNERS)) return;
      turn(event.key === 'ArrowLeft' ? -1 : 1);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [turn]);

  // Have the neighbouring pages ready so a flip shows content at once.
  useEffect(() => {
    void prefetchDayPage(queryClient, diaryId, addDays(date, -1));
    void prefetchDayPage(queryClient, diaryId, addDays(date, 1));
  }, [queryClient, diaryId, date]);

  useEffect(() => {
    if (diary) document.title = `${formatLongDate(date)} · ${diary.name} · Lifebook`;
  }, [diary, date]);

  if (diaries.isPending) return <Skeleton className="mx-auto h-[60dvh] max-w-3xl" />;
  if (!diary) {
    return (
      <div className="mx-auto grid max-w-3xl gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold">Diary not found</h1>
        <p className="text-muted-foreground">It may have been deleted.</p>
        <Button asChild variant="outline" className="justify-self-center">
          <Link href="/diaries">Back to diaries</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <header className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0">
          <Link
            href={`/diaries/${diaryId}`}
            className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm underline-offset-4 hover:underline"
          >
            <CalendarDaysIcon className="size-4" aria-hidden />
            {diary.icon ? `${diary.icon} ` : ''}
            {diary.name}
          </Link>
          <h1 className="truncate text-xl font-semibold" aria-live="polite">
            {formatLongDate(date)}
          </h1>
        </div>
        <nav aria-label="Pages" className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous day"
            aria-keyshortcuts="ArrowLeft"
            onClick={() => {
              turn(-1);
            }}
          >
            <ChevronLeftIcon />
          </Button>
          <Input
            type="date"
            aria-label="Jump to date"
            className="w-40"
            value={date}
            onChange={(event) => {
              go(event.target.value);
            }}
          />
          <Button
            variant="outline"
            size="icon"
            aria-label="Next day"
            aria-keyshortcuts="ArrowRight"
            onClick={() => {
              turn(1);
            }}
          >
            <ChevronRightIcon />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={date === today}
            onClick={() => {
              go(today);
            }}
          >
            Today
          </Button>
        </nav>
      </header>
      <div className="sticky top-16 z-20 flex min-h-10 items-center">
        {activeEditor ? (
          <EditorToolbar editor={activeEditor} />
        ) : (
          <p className="text-muted-foreground text-sm">Click into the page to start writing.</p>
        )}
      </div>
      <PageFlip pageKey={date} direction={flip.direction}>
        <DayPage diary={diary} date={date} onFocusEditor={setActiveEditor} />
      </PageFlip>
    </div>
  );
}
