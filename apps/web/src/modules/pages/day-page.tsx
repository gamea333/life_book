'use client';

import type { DiaryResponse, EntryResponse } from '@lifebook/shared';
import type { Editor } from '@tiptap/react';
import {
  FileAudioIcon,
  ImageIcon,
  LockIcon,
  MicIcon,
  PlusIcon,
  SparklesIcon,
  VideoIcon,
} from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Paper } from '@/components/paper/paper';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { EntryDraft } from '../editor/entry-drafts';
import { EntryEditor } from '../editor/entry-editor';
import { EntryDrawer } from '../entries/entry-drawer';
import { EntryPhoto } from '../entries/entry-photo';
import { isRecording } from '../entries/entry-queries';
import { ENTRY_STATUS_LABELS, isProcessing } from '../entries/entry-status';
import { lockedEntryStore, useOpenedEntries } from '../locked/locked-entries';
import { lockedKeys, useDiaryKey } from '../locked/locked-keys';
import { UnlockDiaryForm } from '../locked/unlock-diary-form';
import { CaptureDialog, type CaptureMode } from '../recording/capture-dialog';
import { DailySummaryCard } from '../summaries/daily-summary-card';
import type { UploadView } from '../uploads/upload-manager';
import { useUploads } from '../uploads/use-uploads';
import { addDays, formatTime, todayInIndia } from './local-dates';
import { useDayPage, usePageDrafts, useStoreSavedEntry } from './page-queries';

interface Slot {
  id: string;
  entry: EntryResponse | null;
  draft?: EntryDraft;
}

/** Saved entries, then unsaved local drafts, then empty new entries; each id once. */
function pageSlots(entries: EntryResponse[], drafts: EntryDraft[], newIds: string[]): Slot[] {
  const seen = new Set<string>();
  const slots: Slot[] = [];
  const add = (slot: Slot) => {
    if (seen.has(slot.id)) return;
    seen.add(slot.id);
    slots.push(slot);
  };
  for (const entry of entries) add({ id: entry.id, entry });
  for (const draft of drafts) add({ id: draft.entryId, entry: null, draft });
  for (const id of newIds) add({ id, entry: null });
  return slots;
}

interface DayPageProps {
  diary: DiaryResponse;
  date: string;
  onFocusEditor: (editor: Editor) => void;
}

/** One diary page: the day's entries in capture order, each editable in place (ENT-11). */
export function DayPage({ diary, date, onFocusEditor }: DayPageProps) {
  const page = useDayPage(diary.id, date);
  const drafts = usePageDrafts(diary.id, date);
  const storeSaved = useStoreSavedEntry(diary.id, date);
  // A blank page offers one new entry; its id is kept so a draft of it survives reloads.
  const [firstId] = useState(() => crypto.randomUUID());
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [capture, setCapture] = useState<CaptureMode | null>(null);
  const uploads = useUploads();
  const detail = useEntryDetailParam();
  // The API accepts dates up to one day ahead of the home timezone (ENT-13).
  const writable = date <= addDays(todayInIndia(), 1);
  // Locked diaries: entries are opened and sealed on this device, and keep no local drafts.
  const locked = diary.locked;
  const key = useDiaryKey(diary.id);
  const opened = useOpenedEntries(diary.id, locked ? page.data?.entries : undefined, key);
  const store = useMemo(() => (locked && key ? lockedEntryStore(key) : undefined), [locked, key]);
  const entries = locked ? opened.data : page.data?.entries;
  const pageDrafts = useMemo(() => (locked ? [] : drafts.data), [locked, drafts.data]);

  const slots = useMemo(() => {
    if (!entries || !pageDrafts) return [];
    const base = pageSlots(entries, pageDrafts, []);
    const newIds = base.length === 0 && writable ? [firstId, ...addedIds] : addedIds;
    return pageSlots(entries, pageDrafts, newIds);
  }, [entries, pageDrafts, writable, firstId, addedIds]);

  if (locked && !key) {
    return (
      <Paper theme={diary.theme} className="min-h-[60dvh]">
        <UnlockDiaryForm diary={diary} />
      </Paper>
    );
  }

  if (page.isError || opened.isError) {
    return (
      <Paper theme={diary.theme} className="min-h-[60dvh] font-sans">
        <p>This page couldn’t be loaded.</p>
        <Button variant="outline" size="sm" onClick={() => void page.refetch()}>
          Try again
        </Button>
      </Paper>
    );
  }

  if (!page.data || !entries || !pageDrafts) {
    return (
      <Paper theme={diary.theme} className="min-h-[60dvh]" aria-busy aria-label="Loading page">
        <Skeleton className="mt-2 h-4 w-24" />
        <Skeleton className="mt-6 h-4 w-3/4" />
        <Skeleton className="mt-4 h-4 w-2/3" />
      </Paper>
    );
  }

  return (
    <Paper theme={diary.theme} className="min-h-[60dvh]">
      {(page.data.summary !== null || page.data.entries.length > 0) && diary.aiEnabled && (
        <DailySummaryCard
          key={page.data.summary?.generatedAt ?? 'none'}
          diaryId={diary.id}
          date={date}
          summary={page.data.summary}
        />
      )}
      {slots.length === 0 && (
        <p className="text-paper-ink/60 font-sans text-sm leading-8">
          This page is still blank. Come back on the day to write it.
        </p>
      )}
      <div className="grid gap-8">
        {slots.map((slot, index) => {
          const media = slot.entry && slot.entry.type !== 'text' && (
            <MediaEntry
              key={slot.id}
              entry={slot.entry}
              upload={uploads.find((u) => u.entryId === slot.id)}
              onOpen={() => {
                detail.open(slot.id);
              }}
            />
          );
          if (slot.entry && isRecording(slot.entry)) return media;
          const recordedAt = slot.entry?.recordedAt ?? slot.draft?.recordedAt;
          const time = recordedAt ? formatTime(recordedAt) : undefined;
          const editor = (
            <EntryEditor
              key={slot.id}
              entryId={slot.id}
              diaryId={diary.id}
              entryDate={date}
              entry={slot.entry}
              draft={slot.draft}
              label={
                time
                  ? `${media ? 'Caption' : 'Entry'} at ${time}`
                  : `New entry ${String(index + 1)}`
              }
              heading={media ? 'Caption' : (time ?? 'New entry')}
              onSaved={storeSaved}
              onFocusEditor={onFocusEditor}
              autoFocus={index === slots.length - 1 && addedIds.includes(slot.id)}
              store={store}
              actions={
                slot.entry &&
                !media &&
                !locked && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-paper-ink/60 size-7"
                    aria-label={`Insight for the entry at ${time ?? ''}`}
                    onClick={() => {
                      detail.open(slot.id);
                    }}
                  >
                    <SparklesIcon />
                  </Button>
                )
              }
            />
          );
          if (!slot.entry || !media) return editor;
          return (
            <div key={slot.id}>
              {media}
              <EntryPhoto entry={slot.entry} />
              {editor}
            </div>
          );
        })}
      </div>
      {writable && (
        <div className="text-paper-ink/70 mt-4 -ml-3 flex flex-wrap gap-1 font-sans">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setAddedIds((ids) => [...ids, crypto.randomUUID()]);
            }}
          >
            <PlusIcon /> Add entry
          </Button>
          {locked ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                lockedKeys.forget(diary.id);
              }}
            >
              <LockIcon /> Lock now
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCapture('voice');
                }}
              >
                <MicIcon /> Record voice
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCapture('video');
                }}
              >
                <VideoIcon /> Record video
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setCapture('file');
                }}
              >
                <FileAudioIcon /> Upload file
              </Button>
            </>
          )}
        </div>
      )}
      <EntryDrawer
        open={detail.entryId !== null}
        entry={page.data.entries.find((e) => e.id === detail.entryId)}
        startAt={detail.startAt}
        onClose={detail.close}
      />
      <CaptureDialog diaryId={diary.id} entryDate={date} mode={capture} onModeChange={setCapture} />
    </Paper>
  );
}

/**
 * The entry open in the detail drawer, kept in the address (`?entry=<id>&t=<seconds>`) so a
 * search result or Ask citation can link straight to it. Day pages change the URL with
 * history.pushState, which Next keeps useSearchParams in step with.
 */
function useEntryDetailParam() {
  const params = useSearchParams();
  const entryId = params.get('entry');
  const t = Number(params.get('t'));
  const setUrl = (change: (url: URL) => void, push: boolean) => {
    const url = new URL(window.location.href);
    change(url);
    if (push) window.history.pushState(null, '', url);
    else window.history.replaceState(null, '', url);
  };
  return {
    entryId,
    startAt: Number.isFinite(t) && t > 0 ? t : undefined,
    open: (id: string) => {
      setUrl((url) => {
        url.searchParams.set('entry', id);
        url.searchParams.delete('t');
      }, true);
    },
    close: () => {
      setUrl((url) => {
        url.searchParams.delete('entry');
        url.searchParams.delete('t');
      }, false);
    },
  };
}

/** A voice, video or photo entry: its time, title and where it is in upload and processing. */
function MediaEntry({
  entry,
  upload,
  onOpen,
}: {
  entry: EntryResponse;
  upload: UploadView | undefined;
  onOpen: () => void;
}) {
  const Icon = entry.type === 'video' ? VideoIcon : entry.type === 'image' ? ImageIcon : MicIcon;
  const status =
    upload && upload.phase !== 'done'
      ? upload.phase === 'failed'
        ? 'Upload failed'
        : `Uploading ${String(upload.percent)}%`
      : ENTRY_STATUS_LABELS[entry.status];
  return (
    <article className="text-paper-ink/80 flex items-center gap-2 font-sans text-sm leading-8">
      <Icon className="size-4" aria-hidden />
      <button
        type="button"
        onClick={onOpen}
        className="hover:text-paper-ink underline-offset-4 hover:underline"
      >
        {formatTime(entry.recordedAt)} ·{' '}
        {entry.title ??
          (entry.type === 'video' ? 'Video' : entry.type === 'image' ? 'Photo' : 'Voice note')}
      </button>
      <span
        className={
          entry.status === 'FAILED'
            ? 'bg-destructive/10 text-destructive rounded-full px-2 text-xs leading-6'
            : isProcessing(entry.status) || upload
              ? 'bg-paper-ink/10 rounded-full px-2 text-xs leading-6'
              : 'text-paper-ink/60 text-xs'
        }
      >
        {status}
      </span>
    </article>
  );
}
