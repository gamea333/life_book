'use client';

import { tiptapToPlainText, type EntryResponse } from '@lifebook/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { api } from '@/lib/api';
import { entryKeys, pickPlayable, useEntryMedia, usePlaybackToken } from './entry-queries';

/** The picture of a photo entry (ENT-14), once the server has prepared it. */
export function EntryPhoto({ entry }: { entry: EntryResponse }) {
  const media = useEntryMedia(entry);
  const asset = media.data ? pickPlayable(media.data) : undefined;
  const token = usePlaybackToken(asset?.id);
  const queryClient = useQueryClient();
  const tokenRefreshes = useRef(0);

  if (media.isLoading || token.isLoading) return <Skeleton className="h-64 w-full" />;
  if (!asset || !token.data) return null;
  return (
    // The picture is decrypted per request behind a short-lived token, so it cannot be optimised.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={api.media.streamUrl(asset.id, token.data.token)}
      width={asset.width ?? undefined}
      height={asset.height ?? undefined}
      alt={(entry.content && tiptapToPlainText(entry.content)) || 'Photo without a caption'}
      className="h-auto max-h-[28rem] w-auto max-w-full rounded-lg"
      onError={() => {
        // Most often an expired token; a picture that keeps failing is left alone.
        if (tokenRefreshes.current >= 3) return;
        tokenRefreshes.current += 1;
        void queryClient.invalidateQueries({ queryKey: entryKeys.playback(asset.id) });
      }}
    />
  );
}
