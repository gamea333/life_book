'use client';

import type { DiaryResponse } from '@lifebook/shared';
import { CameraIcon, MicIcon, PencilLineIcon, XIcon, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Paper } from '@/components/paper/paper';
import { Button } from '@/components/ui/button';
import { EntryEditor } from '../editor/entry-editor';
import { dateInIndia, formatLongDate, formatTime, todayInIndia } from '../pages/local-dates';
import { useStoreSavedEntry } from '../pages/page-queries';
import { RecorderPanel } from '../recording/recorder-panel';
import { recordedFile } from '../recording/use-media-recorder';
import { queueEntry, type QueuedFile } from '../uploads/queue-entry';
import { PhotoForm } from './photo-form';

/** What is open below the three buttons. Each opening has its own id, so it starts empty. */
type Open =
  | { mode: 'write'; id: string; date: string }
  | { mode: 'voice'; id: string }
  | { mode: 'photo'; id: string; file: File };

function CaptureButton({
  icon: Icon,
  label,
  active,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant={active ? 'default' : 'outline'}
      aria-pressed={active}
      className="h-24 flex-col text-base whitespace-normal [&_svg]:size-6"
      onClick={onClick}
    >
      <Icon aria-hidden /> {label}
    </Button>
  );
}

function QuickWrite({ diary, id, date }: { diary: DiaryResponse; id: string; date: string }) {
  const onSaved = useStoreSavedEntry(diary.id, date);
  return (
    <Paper theme={diary.theme} className="min-h-48">
      <EntryEditor
        entryId={id}
        diaryId={diary.id}
        entryDate={date}
        entry={null}
        label="New entry"
        heading="New entry"
        onSaved={onSaved}
        onFocusEditor={() => undefined}
        autoFocus
      />
    </Paper>
  );
}

/**
 * The first thing on the home page (ENT-15): write, record or add a photo in one tap. Entries go to
 * today's page of the first diary, with the time filled in; another diary can be picked.
 */
export function QuickCapture({ diaries }: { diaries: DiaryResponse[] }) {
  const router = useRouter();
  const photoInput = useRef<HTMLInputElement>(null);
  const unsaved = useRef(false);
  const [open, setOpen] = useState<Open | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);

  // Locked diaries need their passphrase first, so they are written on their own pages.
  const usable = diaries.filter((d) => !d.locked);
  const diary = usable.find((d) => d.id === chosenId) ?? usable[0];
  if (!diary) return null;

  const today = todayInIndia();

  /** Changes what is open, unless that would drop a recording the user wants to keep. */
  const show = (next: Open | null) => {
    if (unsaved.current && !window.confirm('Discard this recording? It hasn’t been saved.')) return;
    unsaved.current = false;
    setOpen(next);
  };

  const save = async (file: QueuedFile) => {
    try {
      await queueEntry(diary.id, file);
    } catch {
      toast.error('Couldn’t keep that on this device. Check free space and try again.');
      return;
    }
    unsaved.current = false;
    setOpen(null);
    const page = `/diaries/${diary.id}/${dateInIndia(file.recordedAt)}`;
    toast(`Saved to ${diary.name} at ${formatTime(file.recordedAt)}`, {
      action: {
        label: 'View',
        onClick: () => {
          router.push(page);
        },
      },
    });
  };

  return (
    <section aria-labelledby="quick-capture" className="grid gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 id="quick-capture" className="text-2xl font-semibold tracking-tight">
          {formatLongDate(today)}
        </h1>
        <div className="flex items-center gap-3 text-sm">
          <select
            aria-label="Save to"
            className="border-input bg-background h-9 max-w-48 rounded-md border px-3"
            value={diary.id}
            // An open entry already belongs to its diary.
            disabled={open?.mode === 'write'}
            onChange={(event) => {
              setChosenId(event.target.value);
            }}
          >
            {usable.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <Link
            href={`/diaries/${diary.id}/${today}`}
            className="text-primary underline-offset-4 hover:underline"
          >
            Open today
          </Link>
        </div>
      </header>

      <div className="grid grid-cols-3 gap-3">
        <CaptureButton
          icon={PencilLineIcon}
          label="Write"
          active={open?.mode === 'write'}
          onClick={() => {
            show({ mode: 'write', id: crypto.randomUUID(), date: todayInIndia() });
          }}
        />
        <CaptureButton
          icon={MicIcon}
          label="Voice note"
          active={open?.mode === 'voice'}
          onClick={() => {
            show({ mode: 'voice', id: crypto.randomUUID() });
          }}
        />
        <CaptureButton
          icon={CameraIcon}
          label="Photo"
          active={open?.mode === 'photo'}
          onClick={() => {
            photoInput.current?.click();
          }}
        />
      </div>
      {/* Phones offer the camera and the gallery for this input. */}
      <input
        ref={photoInput}
        type="file"
        accept="image/*"
        hidden
        aria-label="Choose a photo"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) show({ mode: 'photo', id: crypto.randomUUID(), file });
        }}
      />

      {open && (
        <div key={open.id} className="bg-card grid gap-3 rounded-xl border p-4">
          <Button
            variant="ghost"
            size="sm"
            className="justify-self-end"
            onClick={() => {
              show(null);
            }}
          >
            {open.mode === 'write' ? (
              'Done'
            ) : (
              <>
                <XIcon /> Cancel
              </>
            )}
          </Button>
          {open.mode === 'write' && <QuickWrite diary={diary} id={open.id} date={open.date} />}
          {open.mode === 'voice' && (
            <RecorderPanel
              type="audio"
              autoStart
              onUnsavedChange={(value) => {
                unsaved.current = value;
              }}
              onSave={(recording) => void save(recordedFile('audio', recording))}
            />
          )}
          {open.mode === 'photo' && (
            <PhotoForm
              file={open.file}
              onChooseAnother={() => {
                photoInput.current?.click();
              }}
              onSave={(photo, caption) =>
                void save({
                  type: 'image',
                  label: caption ? `Photo · ${caption.slice(0, 40)}` : 'Photo',
                  file: photo,
                  mime: photo.type,
                  durationSeconds: undefined,
                  caption: caption || undefined,
                  recordedAt: new Date(),
                })
              }
            />
          )}
        </div>
      )}
    </section>
  );
}
