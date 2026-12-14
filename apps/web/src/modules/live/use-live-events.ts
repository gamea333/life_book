import { isApiError, readEventStream } from '@lifebook/api-client';
import { serverEventSchema } from '@lifebook/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/lib/api';
import { applyServerEvent } from './apply-server-event';

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/**
 * Keeps the app in step with the server's live events (`GET /v1/events`), such as an entry
 * moving through processing. The stream ends whenever the access token expires; it reconnects
 * at once with a fresh token, or with backoff after errors, and refetches what may have changed
 * while it was away. Mounted once, in the signed-in shell.
 */
export function useLiveEvents() {
  const queryClient = useQueryClient();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const cancelled = () => signal.aborted;

    const run = async () => {
      let failures = 0;
      let connectedBefore = false;
      while (!cancelled()) {
        try {
          const response = await api.events(signal);
          if (!response.body) throw new Error('No event stream');
          // Events sent while disconnected are gone: refetch what they could have changed.
          if (connectedBefore) {
            void queryClient.invalidateQueries({ queryKey: ['pages'] });
            void queryClient.invalidateQueries({ queryKey: ['entry'] });
          }
          connectedBefore = true;
          failures = 0;
          for await (const message of readEventStream(response.body)) {
            const parsed = serverEventSchema.safeParse(JSON.parse(message.data));
            if (parsed.success) applyServerEvent(queryClient, parsed.data);
          }
        } catch (error) {
          if (cancelled()) return;
          // Signed out: the shell is about to unmount this hook.
          if (isApiError(error) && error.status === 401) return;
          failures += 1;
        }
        const backoff = failures === 0 ? 250 : Math.min(30_000, 1_000 * 2 ** failures);
        await sleep(backoff, signal);
      }
    };
    void run();
    return () => {
      controller.abort();
    };
  }, [queryClient]);
}
