'use client';

import { MEDIA_LIMITS, type MediaEntryType } from '@lifebook/shared';
import { UploadIcon } from 'lucide-react';
import { useId, useRef, useState, type DragEvent } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/class-names';
import { checkMediaFile, durationProblem, type MediaLimits } from './capture-rules';
import { useMediaLimits } from './use-media-limits';

export interface PickedFile {
  file: File;
  type: MediaEntryType;
  mime: string;
  durationSeconds: number | undefined;
}

/** The file's length from its metadata, or undefined if the browser cannot tell. */
function readDuration(file: File, type: MediaEntryType): Promise<number | undefined> {
  return new Promise((resolve) => {
    const element = document.createElement(type === 'video' ? 'video' : 'audio');
    const url = URL.createObjectURL(file);
    const finish = (seconds: number | undefined) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      element.removeAttribute('src');
      resolve(seconds);
    };
    const timer = setTimeout(() => {
      finish(undefined);
    }, 5_000);
    element.preload = 'metadata';
    element.onloadedmetadata = () => {
      const { duration } = element;
      // Recordings without a length in their header report Infinity; the server measures them.
      finish(Number.isFinite(duration) && duration > 0 ? duration : undefined);
    };
    element.onerror = () => {
      finish(undefined);
    };
    element.src = url;
  });
}

const ACCEPT = [
  ...MEDIA_LIMITS.audio.mimeTypes,
  ...MEDIA_LIMITS.video.mimeTypes,
  '.m4a',
  '.mov',
].join(',');

function limitText({ maxDurationSeconds, maxBytes }: MediaLimits[MediaEntryType]): string {
  const minutes = maxDurationSeconds / 60;
  return `up to ${String(minutes)} ${minutes === 1 ? 'minute' : 'minutes'} and ${String(maxBytes / (1024 * 1024))} MB`;
}

/** Drop or choose an audio or video file recorded elsewhere. */
export function MediaFilePicker({ onPick }: { onPick: (picked: PickedFile) => void }) {
  const limits = useMediaLimits();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const take = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    const check = checkMediaFile(file, limits);
    if (!check.ok) {
      setProblem(check.message);
      return;
    }
    setChecking(true);
    const durationSeconds = await readDuration(file, check.type);
    setChecking(false);
    const tooLong = durationProblem(check.type, durationSeconds, limits);
    if (tooLong) {
      setProblem(tooLong);
      return;
    }
    onPick({ file, type: check.type, mime: check.mime, durationSeconds });
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    void take(event.dataTransfer.files[0]);
  };

  return (
    <div className="grid gap-3">
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => {
          setDragging(false);
        }}
        onDrop={onDrop}
        className={cn(
          'grid place-items-center gap-3 rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors',
          dragging ? 'border-primary bg-primary/5' : 'border-input',
        )}
      >
        <UploadIcon className="text-muted-foreground size-8" aria-hidden />
        <p className="text-sm">Drop an audio or video file here</p>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          aria-label="Choose an audio or video file"
          onChange={(event) => {
            void take(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        <Button
          variant="outline"
          disabled={checking}
          onClick={() => {
            inputRef.current?.click();
          }}
        >
          {checking ? 'Checking file…' : 'Choose a file'}
        </Button>
        <p className="text-muted-foreground text-xs">
          Audio {limitText(limits.audio)} · video {limitText(limits.video)}
        </p>
      </div>
      {problem && <Alert variant="destructive">{problem}</Alert>}
    </div>
  );
}
