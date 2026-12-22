'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { ACCOUNTS_ENABLED, SIGN_UP_ENABLED } from '../auth/sign-up-enabled';
import { useSession } from '../auth/use-session';
import { GUEST_DEMO_ENABLED } from '../guest/guest-demo-enabled';
import { waitForServer } from '../wake/wait-for-server';

/** The landing page's buttons. Someone already signed in goes on to their diaries. */
export function LandingActions() {
  const { session } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (session.status === 'authenticated') router.replace('/diaries');
  }, [session.status, router]);

  // Wake a sleeping demo server while the visitor reads.
  useEffect(() => {
    if (GUEST_DEMO_ENABLED) void waitForServer();
  }, []);

  return (
    <div className="flex flex-wrap items-center gap-3">
      {GUEST_DEMO_ENABLED && (
        <Button asChild size="lg">
          <Link href="/try">Try it free</Link>
        </Button>
      )}
      {SIGN_UP_ENABLED && (
        <Button asChild size="lg" variant={GUEST_DEMO_ENABLED ? 'outline' : 'default'}>
          <Link href="/signup">Create an account</Link>
        </Button>
      )}
      {ACCOUNTS_ENABLED && (
        <Button asChild size="lg" variant="ghost">
          <Link href="/login">Sign in</Link>
        </Button>
      )}
    </div>
  );
}
