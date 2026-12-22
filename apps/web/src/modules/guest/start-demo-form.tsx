'use client';

import { isApiError } from '@lifebook/api-client';
import { GUEST_LIMITS } from '@lifebook/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { authErrorMessage } from '../auth/error-messages';
import { useSession } from '../auth/use-session';
import { waitForServer } from '../wake/wait-for-server';
import { WakingNotice } from '../wake/waking-notice';

function startErrorMessage(error: unknown): string {
  if (isApiError(error, 'DEMO_FULL'))
    return 'The demo is full right now. Please try again in an hour or two.';
  if (isApiError(error, 'RATE_LIMITED'))
    return 'Several demos were already started from your network. Please try again in an hour.';
  return authErrorMessage(error);
}

/** DEMO-1: explains the demo and what AI means for the visitor's words, then starts it. */
export function StartDemoForm() {
  const { session, startGuest } = useSession();
  const ended = useSearchParams().has('ended');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Wake a sleeping server while the visitor reads.
  useEffect(() => {
    void waitForServer();
  }, []);

  const start = async (aiConsent: boolean) => {
    setBusy(true);
    setError(null);
    try {
      if (!(await waitForServer())) {
        setError('The demo server isn’t answering. Please try again in a few minutes.');
        setBusy(false);
        return;
      }
      // The page redirects to the diaries as soon as the session exists.
      await startGuest({ aiConsent });
    } catch (e) {
      setError(startErrorMessage(e));
      setBusy(false);
    }
  };

  if (busy) return <WakingNotice title="Starting your demo" />;
  // A visitor who comes back may still have a demo; the page then goes on to it.
  const checking = session.status === 'loading';

  return (
    <div className="grid gap-4 text-sm">
      {ended && !error && <Alert>Your demo has ended. You can start a new one below.</Alert>}
      {error && <Alert variant="destructive">{error}</Alert>}
      <ul className="grid list-disc gap-1 pl-5">
        <li>Write an entry, save a voice note or a photo, or record a video.</li>
        <li>Read the transcript and summary, then search your diary and ask it questions.</li>
        <li>
          Up to {GUEST_LIMITS.recordings} recordings of {GUEST_LIMITS.recordingSeconds} seconds
          each.
        </li>
        <li>
          Only you can see your demo. It is deleted after {GUEST_LIMITS.lifetimeHours} hours, or as
          soon as you end it.
        </li>
      </ul>
      <p className="text-muted-foreground">
        With AI on, what you write and record is sent to Groq and Google Gemini to transcribe,
        analyse and search it. On their free plans they may keep it to improve their models, so
        please don’t share anything private.{' '}
        <Link href="/privacy" className="underline underline-offset-4">
          How your data is protected
        </Link>
      </p>
      <Button disabled={checking} onClick={() => void start(true)}>
        Agree and start with AI
      </Button>
      <Button variant="outline" disabled={checking} onClick={() => void start(false)}>
        Start without AI
      </Button>
    </div>
  );
}
