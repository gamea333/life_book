'use client';

import {
  CheckIcon,
  ImageIcon,
  MicIcon,
  RotateCwIcon,
  VideoIcon,
  WifiOffIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { uploadManager, type UploadView } from './upload-manager';
import { useUploads } from './use-uploads';

function useSecondsUntil(at: number | undefined): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (at === undefined) return;
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 500);
    return () => {
      clearInterval(timer);
    };
  }, [at]);
  return at === undefined ? undefined : Math.max(0, Math.ceil((at - now) / 1000));
}

function statusText(upload: UploadView, retryIn: number | undefined): string {
  switch (upload.phase) {
    case 'starting':
      return 'Starting…';
    case 'uploading':
      return `Uploading ${String(upload.percent)}%`;
    case 'offline':
      return `Offline, paused at ${String(upload.percent)}%`;
    case 'retrying':
      return `Retrying in ${String(retryIn ?? 0)} s`;
    case 'done':
      return 'Uploaded';
    case 'failed':
      return upload.error ?? 'Upload failed';
  }
}

function UploadRow({ upload }: { upload: UploadView }) {
  const retryIn = useSecondsUntil(upload.retryAt);
  const Icon = upload.type === 'video' ? VideoIcon : upload.type === 'image' ? ImageIcon : MicIcon;
  const status = statusText(upload, retryIn);
  return (
    <li className="grid gap-1.5 py-2">
      <div className="flex items-center gap-2 text-sm">
        <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-medium">{upload.label}</span>
        {upload.phase === 'done' && <CheckIcon className="size-4 text-emerald-600" aria-hidden />}
        {upload.phase === 'offline' && (
          <WifiOffIcon className="text-muted-foreground size-4" aria-hidden />
        )}
        {upload.phase === 'failed' && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Retry upload of ${upload.label}`}
            onClick={() => {
              uploadManager.retry(upload.entryId);
            }}
          >
            <RotateCwIcon />
          </Button>
        )}
        {upload.phase !== 'done' && (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={`Cancel upload of ${upload.label}`}
            onClick={() => {
              void uploadManager.cancel(upload.entryId);
            }}
          >
            <XIcon />
          </Button>
        )}
      </div>
      <div
        role="progressbar"
        aria-label={`Upload of ${upload.label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={upload.percent}
        aria-valuetext={status}
        className="bg-muted h-1.5 overflow-hidden rounded-full"
      >
        <div
          className={
            upload.phase === 'failed'
              ? 'bg-destructive h-full'
              : 'bg-primary h-full transition-[width] duration-300'
          }
          style={{ width: `${String(upload.percent)}%` }}
        />
      </div>
      <p
        className={
          upload.phase === 'failed' ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'
        }
      >
        {status}
      </p>
    </li>
  );
}

/**
 * Uploads in progress, pinned to the corner of every signed-in page so they can be followed
 * (and retried or cancelled) while the user moves around the app.
 */
export function UploadTray() {
  const uploads = useUploads();
  if (uploads.length === 0) return null;
  return (
    <section
      aria-label="Uploads"
      className="bg-popover text-popover-foreground fixed bottom-4 left-4 z-40 md:left-[17rem] w-[min(22rem,calc(100%-2rem))] rounded-xl border px-4 py-2 shadow-lg"
    >
      <ul className="divide-y">
        {uploads.map((upload) => (
          <UploadRow key={upload.entryId} upload={upload} />
        ))}
      </ul>
    </section>
  );
}
