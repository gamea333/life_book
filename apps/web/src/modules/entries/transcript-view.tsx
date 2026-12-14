'use client';

import type { TranscriptResponse } from '@lifebook/shared';
import { PencilIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/class-names';
import { formatDuration } from '../recording/capture-rules';
import { useSaveTranscript } from './entry-queries';

interface TranscriptViewProps {
  transcript: TranscriptResponse;
  /** Playback position, to highlight the segment being heard. */
  currentTime: number;
  onSeek: (seconds: number) => void;
}

/**
 * The transcript as timestamped lines. Clicking a line plays the recording from there; edit mode
 * corrects the words (ENT-8), keeping each line's timing.
 */
export function TranscriptView({ transcript, currentTime, onSeek }: TranscriptViewProps) {
  const [editing, setEditing] = useState<string[] | null>(null);
  const save = useSaveTranscript(transcript.entryId);
  const { segments } = transcript;

  if (segments.length === 0) {
    return <p className="text-muted-foreground text-sm">No speech was found in this recording.</p>;
  }

  if (editing) {
    return (
      <form
        className="grid gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(
            { segments: segments.map((s, i) => ({ ...s, text: editing[i] ?? s.text })) },
            {
              onSuccess: () => {
                setEditing(null);
                toast.success('Transcript saved');
              },
              onError: () => toast.error('Couldn’t save the transcript. Try again.'),
            },
          );
        }}
      >
        {segments.map((segment, i) => (
          <label key={`${String(segment.start)}-${String(i)}`} className="grid gap-1">
            <span className="text-muted-foreground font-mono text-xs">
              {formatDuration(segment.start)}
            </span>
            <textarea
              value={editing[i] ?? ''}
              rows={Math.max(1, Math.ceil((editing[i] ?? '').length / 60))}
              onChange={(event) => {
                const next = [...editing];
                next[i] = event.target.value;
                setEditing(next);
              }}
              className="border-input bg-background rounded-md border px-3 py-2 text-sm"
            />
          </label>
        ))}
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setEditing(null);
            }}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save transcript'}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between">
        {transcript.editedByUser && (
          <p className="text-muted-foreground text-xs">Corrected by you</p>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          onClick={() => {
            setEditing(segments.map((s) => s.text));
          }}
        >
          <PencilIcon /> Edit transcript
        </Button>
      </div>
      <ol aria-label="Transcript" className="grid gap-1">
        {segments.map((segment, i) => {
          const active = currentTime >= segment.start && currentTime < segment.end;
          return (
            <li key={`${String(segment.start)}-${String(i)}`}>
              <button
                type="button"
                aria-current={active ? 'true' : undefined}
                aria-label={`Play from ${formatDuration(segment.start)}: ${segment.text}`}
                onClick={() => {
                  onSeek(segment.start);
                }}
                className={cn(
                  'hover:bg-accent grid w-full grid-cols-[3.5rem_1fr] gap-2 rounded-md px-2 py-1 text-left text-sm',
                  active && 'bg-primary/10',
                )}
              >
                <span className="text-muted-foreground font-mono text-xs leading-5">
                  {formatDuration(segment.start)}
                </span>
                <span>{segment.text}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
