'use client';

import { CheckCircle2Icon } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { authErrorMessage } from './error-messages';
import { useSession } from './use-session';

type State =
  { status: 'verifying' } | { status: 'verified' } | { status: 'failed'; message: string };

export function VerifyEmailStatus() {
  const token = useSearchParams().get('token');
  const { session, refreshUser } = useSession();
  const [state, setState] = useState<State>(
    token
      ? { status: 'verifying' }
      : { status: 'failed', message: 'This link is missing its token.' },
  );
  // Tokens are single-use: never send one twice (React runs effects twice in development).
  const sent = useRef(false);

  useEffect(() => {
    if (!token || sent.current) return;
    sent.current = true;
    api.auth
      .verifyEmail(token)
      .then(() => {
        setState({ status: 'verified' });
      })
      .catch((error: unknown) => {
        setState({ status: 'failed', message: authErrorMessage(error) });
      });
  }, [token]);

  useEffect(() => {
    if (state.status === 'verified' && session.status === 'authenticated') void refreshUser();
  }, [state.status, session.status, refreshUser]);

  if (state.status === 'verifying') return <p role="status">Verifying your email…</p>;
  if (state.status === 'failed') return <Alert variant="destructive">{state.message}</Alert>;
  return (
    <div className="grid gap-4" role="status">
      <p className="flex items-center gap-2 font-medium">
        <CheckCircle2Icon className="size-5 text-green-600" aria-hidden />
        Your email is verified.
      </p>
      <Button asChild>
        <Link href={session.status === 'authenticated' ? '/diaries' : '/login'}>Continue</Link>
      </Button>
    </div>
  );
}
