'use client';

import { isApiError } from '@lifebook/api-client';
import type { EntryResponse } from '@lifebook/shared';
import { RotateCwIcon, SparklesIcon, XIcon } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ENTRY_STATUS_LABELS, failureMessage, isProcessing } from './entry-status';
import {
  isRecording,
  useAiQuota,
  useInsight,
  useReanalyzeEntry,
  useRetryEntry,
  useTranscript,
} from './entry-queries';
import { formatTime } from '../pages/local-dates';
import { EntryPhoto } from './entry-photo';
import { InsightView } from './insight-view';
import { MediaPlayer } from './media-player';
import { TranscriptView } from './transcript-view';

const entryName = (entry: EntryResponse) =>
  entry.title ??
  (entry.type === 'video'
    ? 'Video'
    : entry.type === 'audio'
      ? 'Voice note'
      : entry.type === 'image'
        ? 'Photo'
        : 'Entry');

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

const errorText = (error: unknown, fallback: string) =>
  isApiError(error) && error.problem?.detail ? error.problem.detail : fallback;

function EntryDetail({ entry, startAt }: { entry: EntryResponse; startAt: number | undefined }) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [time, setTime] = useState(startAt ?? 0);
  const transcript = useTranscript(entry);
  const insight = useInsight(entry.id);
  const quota = useAiQuota();
  const retry = useRetryEntry(entry);
  const reanalyze = useReanalyzeEntry(entry);
  const isMedia = isRecording(entry);
  const processing = isProcessing(entry.status);
  const left = quota.data?.quotas.find((q) => q.action === 'reanalyze');

  const seek = (seconds: number) => {
    const element = mediaRef.current;
    if (!element) return;
    element.currentTime = seconds;
    setTime(seconds);
    void element.play().catch(() => undefined);
  };

  return (
    <div className="grid gap-6">
      {entry.status === 'FAILED' && (
        <Alert variant="destructive" className="flex-wrap">
          <p className="flex-1">{failureMessage(entry.failureCode)}</p>
          <Button
            size="sm"
            variant="outline"
            disabled={retry.isPending}
            onClick={() => {
              retry.mutate(undefined, {
                onError: (error) => toast.error(errorText(error, 'Couldn’t retry. Try again.')),
              });
            }}
          >
            <RotateCwIcon /> Retry
          </Button>
        </Alert>
      )}
      {processing && (
        <p role="status" className="text-muted-foreground text-sm">
          {ENTRY_STATUS_LABELS[entry.status]}… This page updates by itself when it’s done.
        </p>
      )}

      {isMedia && (
        <MediaPlayer entry={entry} mediaRef={mediaRef} startAt={startAt} onTime={setTime} />
      )}

      {entry.type === 'image' && <EntryPhoto entry={entry} />}

      {isMedia && (transcript.data || transcript.isLoading) && (
        <Section title="Transcript">
          {transcript.data ? (
            <TranscriptView transcript={transcript.data} currentTime={time} onSeek={seek} />
          ) : (
            <Skeleton className="h-20 w-full" />
          )}
        </Section>
      )}

      <Section title="Insight">
        {insight.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : insight.data?.insight ? (
          <>
            {insight.data.stale && (
              <p role="status" className="text-muted-foreground text-xs">
                Out of date: the entry changed since this was made.
              </p>
            )}
            <InsightView insight={insight.data.insight} />
          </>
        ) : (
          <p className="text-muted-foreground text-sm">
            {processing || insight.data?.stale
              ? 'Analysing…'
              : 'No insight yet. It appears after the entry is analysed.'}
          </p>
        )}
      </Section>

      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        <Button
          variant="outline"
          size="sm"
          disabled={
            reanalyze.isPending || processing || entry.status === 'FAILED' || left?.remaining === 0
          }
          onClick={() => {
            reanalyze.mutate(undefined, {
              onSuccess: ({ remaining }) =>
                toast.success(`Analysing again · ${String(remaining)} left today`),
              onError: (error) => toast.error(errorText(error, 'Couldn’t start the analysis.')),
            });
          }}
        >
          <SparklesIcon /> Analyse again
        </Button>
        {left && (
          <p className="text-muted-foreground text-xs">
            {left.remaining} of {left.limit} left today
          </p>
        )}
      </div>
    </div>
  );
}

interface EntryDrawerProps {
  /** The open entry, or undefined when none is (or it is not on this page). */
  entry: EntryResponse | undefined;
  open: boolean;
  startAt: number | undefined;
  onClose: () => void;
}

/** Side panel with one entry's player, transcript, insight and actions (ENT-6..8). */
export function EntryDrawer({ entry, open, startAt, onClose }: EntryDrawerProps) {
  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <DialogPrimitive.Content className="bg-popover text-popover-foreground fixed inset-y-0 right-0 z-50 grid w-full max-w-lg grid-rows-[auto_1fr] border-l shadow-xl">
          <header className="flex items-start gap-3 border-b px-6 py-4">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate text-lg font-semibold">
                {entry ? entryName(entry) : 'Entry'}
              </DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-muted-foreground text-sm">
                {entry
                  ? `${formatTime(entry.recordedAt)} · ${ENTRY_STATUS_LABELS[entry.status]}`
                  : 'This entry isn’t on this page.'}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close">
                <XIcon />
              </Button>
            </DialogPrimitive.Close>
          </header>
          <div className="overflow-y-auto px-6 py-5">
            {entry && <EntryDetail key={entry.id} entry={entry} startAt={startAt} />}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
