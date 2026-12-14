'use client';

import type { DiaryResponse, EntryResponse } from '@lifebook/shared';
import type { Editor } from '@tiptap/react';
import { FileAudioIcon, MicIcon, PlusIcon, VideoIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Paper } from '@/components/paper/paper';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import type { EntryDraft } from '../editor/entry-drafts';
import { EntryEditor } from '../editor/entry-editor';
import { ENTRY_STATUS_LABELS, isProcessing } from '../entries/entry-status';
import { CaptureDialog, type CaptureMode } from '../recording/capture-dialog';
import type { UploadView } from '../uploads/upload-manager';
import { useUploads } from '../uploads/use-uploads';
import { addDays, todayLocal } from './local-dates';
import { useDayPage, usePageDrafts, useStoreSavedEntry } from './page-queries';

interface Slot {
  id: string;
  entry: EntryResponse | null;
  draft?: EntryDraft;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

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
  // The API accepts dates up to one day ahead of the home timezone (ENT-13).
  const writable = date <= addDays(todayLocal(), 1);

  const slots = useMemo(() => {
    if (!page.data || !drafts.data) return [];
    const base = pageSlots(page.data.entries, drafts.data, []);
    const newIds = base.length === 0 && writable ? [firstId, ...addedIds] : addedIds;
    return pageSlots(page.data.entries, drafts.data, newIds);
  }, [page.data, drafts.data, writable, firstId, addedIds]);

  if (page.isError) {
    return (
      <Paper theme={diary.theme} className="min-h-[60dvh] font-sans">
        <p>This page couldn’t be loaded.</p>
        <Button variant="outline" size="sm" onClick={() => void page.refetch()}>
          Try again
        </Button>
      </Paper>
    );
  }

  if (!page.data || !drafts.data) {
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
      {slots.length === 0 && (
        <p className="text-paper-ink/60 font-sans text-sm leading-8">
          This page is still blank. Come back on the day to write it.
        </p>
      )}
      <div className="grid gap-8">
        {slots.map((slot, index) => {
          if (slot.entry && slot.entry.type !== 'text')
            return (
              <MediaEntry
                key={slot.id}
                entry={slot.entry}
                upload={uploads.find((u) => u.entryId === slot.id)}
              />
            );
          const recordedAt = slot.entry?.recordedAt ?? slot.draft?.recordedAt;
          const time = recordedAt ? timeFormat.format(new Date(recordedAt)) : undefined;
          return (
            <EntryEditor
              key={slot.id}
              entryId={slot.id}
              diaryId={diary.id}
              entryDate={date}
              entry={slot.entry}
              draft={slot.draft}
              label={time ? `Entry at ${time}` : `New entry ${String(index + 1)}`}
              heading={time ?? 'New entry'}
              onSaved={storeSaved}
              onFocusEditor={onFocusEditor}
              autoFocus={index === slots.length - 1 && addedIds.includes(slot.id)}
            />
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
        </div>
      )}
      <CaptureDialog diaryId={diary.id} entryDate={date} mode={capture} onModeChange={setCapture} />
    </Paper>
  );
}

/** A voice or video entry: its time, title and where it is in upload and processing. */
function MediaEntry({ entry, upload }: { entry: EntryResponse; upload: UploadView | undefined }) {
  const Icon = entry.type === 'video' ? VideoIcon : MicIcon;
  const status =
    upload && upload.phase !== 'done'
      ? upload.phase === 'failed'
        ? 'Upload failed'
        : `Uploading ${String(upload.percent)}%`
      : ENTRY_STATUS_LABELS[entry.status];
  return (
    <article className="text-paper-ink/80 flex items-center gap-2 font-sans text-sm leading-8">
      <Icon className="size-4" aria-hidden />
      <span>
        {timeFormat.format(new Date(entry.recordedAt))} ·{' '}
        {entry.title ?? (entry.type === 'video' ? 'Video' : 'Voice note')}
      </span>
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
