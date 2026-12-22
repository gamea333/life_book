'use client';

import { useParams, usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useDiaries } from '@/modules/diaries/diary-queries';
import { NewDiaryButton } from '@/modules/diaries/new-diary-button';
import { GuestBanner } from '@/modules/guest/guest-banner';
import { useLiveEvents } from '@/modules/live/use-live-events';
import { AppShell } from '@/modules/shell/app-shell';
import { HeaderTools } from '@/modules/shell/header-tools';
import { UploadTray } from '@/modules/uploads/upload-tray';
import { useUploadSync } from '@/modules/uploads/use-uploads';
import { UserMenu } from './user-menu';
import { useSession } from './use-session';
import { VerifyEmailBanner } from './verify-email-banner';

function DiariesShell({
  children,
  user,
}: {
  children: ReactNode;
  user: Parameters<typeof UserMenu>[0]['user'];
}) {
  const { data: diaries } = useDiaries();
  const { diaryId } = useParams<{ diaryId?: string }>();
  useUploadSync(user.id);
  useLiveEvents();
  return (
    <AppShell
      diaries={diaries}
      activeDiaryId={diaryId}
      action={<NewDiaryButton />}
      userMenu={<UserMenu user={user} />}
      tools={<HeaderTools />}
    >
      {user.demoExpiresAt && <GuestBanner demoExpiresAt={user.demoExpiresAt} />}
      {!user.emailVerified && <VerifyEmailBanner email={user.email} />}
      {children}
      <UploadTray />
    </AppShell>
  );
}

/** Guards the signed-in app: restores the session, or sends the visitor to sign in. */
export function SignedInShell({ children }: { children: ReactNode }) {
  const { session, forgetLocally } = useSession();
  const guest = session.status === 'authenticated' && session.user.demoExpiresAt !== null;
  const wasGuest = useRef(false);
  const router = useRouter();
  const pathname = usePathname();

  // Depends on the status, not the session object: forgetLocally replaces that object, and running
  // twice would send a guest on to sign in.
  useEffect(() => {
    if (session.status === 'authenticated') {
      wasGuest.current = guest;
    } else if (session.status === 'anonymous') {
      if (wasGuest.current) {
        // Ended by the guest or by time: nothing of the demo may stay in this browser.
        forgetLocally();
        router.replace('/try?ended=1');
      } else {
        router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      }
    }
  }, [session.status, guest, forgetLocally, router, pathname]);

  if (session.status !== 'authenticated') {
    return (
      <div className="flex min-h-dvh items-center justify-center" aria-busy="true">
        <Skeleton className="h-6 w-40" />
        <span className="sr-only">Loading</span>
      </div>
    );
  }
  return <DiariesShell user={session.user}>{children}</DiariesShell>;
}
