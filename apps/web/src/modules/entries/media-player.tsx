'use client';

import type { EntryResponse } from '@lifebook/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, type RefObject } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { entryKeys, pickPlayable, useEntryMedia, usePlaybackToken } from './entry-queries';

interface MediaPlayerProps {
  entry: EntryResponse;
  /** Shared with the transcript, which seeks it. */
  mediaRef: RefObject<HTMLMediaElement | null>;
  /** Seconds to start from, e.g. a search result's moment. */
  startAt?: number | undefined;
  onTime: (seconds: number) => void;
}

/**
 * Plays a voice or video entry through the API's decrypting stream, which supports seeking
 * (HTTP Range). The short-lived token rides in the URL; when it expires mid-playback a new one
 * is fetched and playback continues from the same moment.
 */
export function MediaPlayer({ entry, mediaRef, startAt, onTime }: MediaPlayerProps) {
  const media = useEntryMedia(entry);
  const asset = media.data ? pickPlayable(media.data) : undefined;
  const token = usePlaybackToken(asset?.id);
  const queryClient = useQueryClient();
  const resumeAt = useRef<number | null>(startAt ?? null);
  const tokenRefreshes = useRef(0);

  const src = asset && token.data ? api.media.streamUrl(asset.id, token.data.token) : undefined;

  if (media.isLoading || token.isLoading) {
    return <Skeleton className={entry.type === 'video' ? 'aspect-video w-full' : 'h-12 w-full'} />;
  }
  if (!asset || !src) {
    return <p className="text-muted-foreground text-sm">The recording isn’t ready to play yet.</p>;
  }

  const common = {
    ref: (element: HTMLMediaElement | null) => {
      mediaRef.current = element;
    },
    src,
    controls: true,
    preload: 'metadata' as const,
    onLoadedMetadata: (event: { currentTarget: HTMLMediaElement }) => {
      if (resumeAt.current !== null) {
        event.currentTarget.currentTime = resumeAt.current;
        resumeAt.current = null;
      }
    },
    onTimeUpdate: (event: { currentTarget: HTMLMediaElement }) => {
      onTime(event.currentTarget.currentTime);
    },
    onError: (event: { currentTarget: HTMLMediaElement }) => {
      // Most often an expired token: fetch a new one and pick up where playback was. A file
      // that keeps failing is left alone.
      if (tokenRefreshes.current >= 3) return;
      tokenRefreshes.current += 1;
      resumeAt.current = event.currentTarget.currentTime;
      void queryClient.invalidateQueries({ queryKey: entryKeys.playback(asset.id) });
    },
  };

  return entry.type === 'video' ? (
    <video
      {...common}
      playsInline
      aria-label="Video recording"
      className="aspect-video w-full rounded-lg bg-black"
    />
  ) : (
    <audio {...common} aria-label="Voice recording" className="w-full" />
  );
}
