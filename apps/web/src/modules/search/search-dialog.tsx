'use client';

import type { EntryType, SearchResult } from '@lifebook/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileTextIcon, ImageIcon, MicIcon, SearchIcon, VideoIcon } from 'lucide-react';
import Link from 'next/link';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useDiaries } from '../diaries/diary-queries';
import { formatDuration } from '../recording/capture-rules';
import { entryHref, highlightParts } from './search-text';

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [value, ms]);
  return debounced;
}

interface Filters {
  diaryId: string;
  type: EntryType | '';
  from: string;
  to: string;
}

const NO_FILTERS: Filters = { diaryId: '', type: '', from: '', to: '' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
const selectClass = 'border-input bg-background h-8 rounded-md border px-2 text-xs';

const TYPE_ICONS = { text: FileTextIcon, audio: MicIcon, video: VideoIcon, image: ImageIcon };

function Highlighted({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((part, i) =>
        part.match ? (
          <mark key={i} className="bg-primary/20 text-foreground rounded-sm">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  );
}

function sourceLabel(result: SearchResult): string {
  if (result.source === 'transcript') {
    return result.startSec === null
      ? 'In the transcript'
      : `In the transcript at ${formatDuration(result.startSec)}`;
  }
  return result.source === 'summary' ? 'In the summary' : 'In the text';
}

/** Moves focus between the result links with the arrow keys. */
function moveFocus(event: KeyboardEvent, list: HTMLElement | null) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const links = [...(list?.querySelectorAll<HTMLAnchorElement>('a[data-result]') ?? [])];
  if (links.length === 0) return;
  event.preventDefault();
  const index = links.indexOf(document.activeElement as HTMLAnchorElement);
  const next =
    event.key === 'ArrowDown'
      ? links[Math.min(links.length - 1, index + 1)]
      : index <= 0
        ? undefined
        : links[index - 1];
  next?.focus();
}

/** Search across diaries (⌘K / Ctrl+K), with filters and the matching words highlighted. */
export function SearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [text, setText] = useState('');
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const q = useDebounced(text.trim(), 250);
  const diaries = useDiaries();
  const listRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useQuery({
    queryKey: ['search', q, filters],
    queryFn: ({ signal }) =>
      api.search(
        {
          q,
          ...(filters.diaryId && { diaryIds: [filters.diaryId] }),
          ...(filters.type && { type: filters.type }),
          ...(filters.from && { from: filters.from }),
          ...(filters.to && { to: filters.to }),
        },
        signal,
      ),
    enabled: open && q.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const diaryName = (id: string) => diaries.data?.find((d) => d.id === id)?.name ?? 'Diary';
  const setFilter = (change: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...change }));
  };
  const items = q.length > 0 ? (results.data?.results ?? []) : [];

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <DialogPrimitive.Content
          className="bg-popover text-popover-foreground fixed top-[10dvh] left-1/2 z-50 grid max-h-[80dvh] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 grid-rows-[auto_auto_1fr] overflow-hidden rounded-xl border shadow-xl"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            inputRef.current?.focus();
          }}
        >
          <DialogPrimitive.Title className="sr-only">Search your diaries</DialogPrimitive.Title>
          <DialogPrimitive.Description className="sr-only">
            Results update as you type. Use the arrow keys to move between them.
          </DialogPrimitive.Description>
          <div className="flex items-center gap-2 border-b px-4">
            <SearchIcon className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <Input
              ref={inputRef}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') moveFocus(event, listRef.current);
              }}
              placeholder="Search entries, transcripts and summaries"
              aria-label="Search"
              className="h-12 border-0 shadow-none focus-visible:-outline-offset-2"
            />
          </div>
          <div
            className="flex flex-wrap items-center gap-2 border-b px-4 py-2"
            role="group"
            aria-label="Filters"
          >
            <select
              aria-label="Diary"
              className={selectClass}
              value={filters.diaryId}
              onChange={(event) => {
                setFilter({ diaryId: event.target.value });
              }}
            >
              <option value="">All diaries</option>
              {diaries.data?.map((diary) => (
                <option key={diary.id} value={diary.id}>
                  {diary.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Entry type"
              className={selectClass}
              value={filters.type}
              onChange={(event) => {
                setFilter({ type: event.target.value as Filters['type'] });
              }}
            >
              <option value="">Any type</option>
              <option value="text">Written</option>
              <option value="audio">Voice</option>
              <option value="video">Video</option>
              <option value="image">Photo</option>
            </select>
            <label className="text-muted-foreground flex items-center gap-1 text-xs">
              From
              <input
                type="date"
                className={selectClass}
                value={filters.from}
                onChange={(event) => {
                  setFilter({ from: event.target.value });
                }}
              />
            </label>
            <label className="text-muted-foreground flex items-center gap-1 text-xs">
              To
              <input
                type="date"
                className={selectClass}
                value={filters.to}
                onChange={(event) => {
                  setFilter({ to: event.target.value });
                }}
              />
            </label>
            {Object.values(filters).some(Boolean) && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setFilters(NO_FILTERS);
                }}
              >
                Clear
              </Button>
            )}
          </div>

          <div className="overflow-y-auto p-2" aria-live="polite" aria-busy={results.isFetching}>
            {q.length === 0 && (
              <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                Search for a word, a person or a feeling, like “investors” or “tired”.
              </p>
            )}
            {results.isError && (
              <p role="alert" className="text-destructive px-2 py-6 text-center text-sm">
                Search isn’t available right now. Try again in a moment.
              </p>
            )}
            {q.length > 0 && results.isSuccess && items.length === 0 && (
              <p className="text-muted-foreground px-2 py-6 text-center text-sm">
                Nothing found for “{q}”.
              </p>
            )}
            {results.data?.degraded && items.length > 0 && (
              <p className="text-muted-foreground px-2 pb-2 text-xs">
                Showing exact word matches only right now.
              </p>
            )}
            <ul ref={listRef} aria-label="Search results" className="grid gap-1">
              {items.map((result) => {
                const Icon = TYPE_ICONS[result.type];
                return (
                  <li key={result.entryId}>
                    <Link
                      data-result
                      href={entryHref(result)}
                      onClick={() => {
                        onOpenChange(false);
                      }}
                      onKeyDown={(event) => {
                        if (
                          event.key === 'ArrowUp' &&
                          event.currentTarget === listRef.current?.querySelector('a')
                        ) {
                          event.preventDefault();
                          inputRef.current?.focus();
                          return;
                        }
                        moveFocus(event, listRef.current);
                      }}
                      className="hover:bg-accent focus-visible:bg-accent grid gap-1 rounded-md px-3 py-2 outline-none"
                    >
                      <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                        <Icon className="size-3.5" aria-hidden />
                        {diaryName(result.diaryId)} ·{' '}
                        {dateFormat.format(new Date(result.entryDate))} · {sourceLabel(result)}
                      </span>
                      {result.title && (
                        <span className="text-sm font-medium">
                          <Highlighted text={result.title} query={q} />
                        </span>
                      )}
                      <span className="text-sm leading-snug">
                        <Highlighted text={result.snippet} query={q} />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
