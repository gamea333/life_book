'use client';

import { isApiError } from '@lifebook/api-client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { waitForServer } from '../wake/wait-for-server';
import { WakingNotice } from '../wake/waking-notice';
import { authErrorMessage } from './error-messages';
import { takePendingSignIn } from './google-sign-in';
import { useSession } from './use-session';

function finishErrorMessage(error: unknown): string {
  if (isApiError(error, 'EMAIL_NOT_VERIFIED'))
    return 'There is already an account with this email address, and it isn’t verified yet. Sign in with its password and verify the address first.';
  if (isApiError(error, 'AUTH_TOKEN_INVALID'))
    return 'That sign-in took too long or was already used. Please try again.';
  return authErrorMessage(error);
}

/** Google sends visitors back here with a one-time code. */
export function FinishGoogleSignIn() {
  const params = useSearchParams();
  const router = useRouter();
  const { signInWithGoogle } = useSession();
  const [error, setError] = useState<string | null>(null);
  // The code works once: never send it twice (React runs effects twice in development).
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const finish = async () => {
      const pending = takePendingSignIn(params.get('state'));
      const code = params.get('code');
      if (!pending || !code) {
        setError('The sign-in with Google was not finished.');
        return;
      }
      try {
        if (!(await waitForServer())) {
          setError('The server isn’t answering. Please try again in a few minutes.');
          return;
        }
        await signInWithGoogle({ code, codeVerifier: pending.codeVerifier });
        router.replace(pending.next);
      } catch (e) {
        setError(finishErrorMessage(e));
      }
    };
    void finish();
  }, [params, router, signInWithGoogle]);

  if (error === null) return <WakingNotice title="Signing you in" />;
  return (
    <div className="grid gap-4">
      <Alert variant="destructive">{error}</Alert>
      <Button asChild>
        <Link href="/login">Back to sign in</Link>
      </Button>
    </div>
  );
}
