'use client';

import { BookOpenIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useSession } from './use-session';

interface AuthCardProps {
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Send signed-in visitors straight to the app (login, signup). */
  redirectIfSignedIn?: boolean;
}

/** Centered card used by every sign-in screen. */
export function AuthCard({
  title,
  description,
  children,
  footer,
  redirectIfSignedIn,
}: AuthCardProps) {
  const { session } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (redirectIfSignedIn && session.status === 'authenticated') router.replace('/diaries');
  }, [redirectIfSignedIn, session.status, router]);

  return (
    <main id="main" className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
        <BookOpenIcon className="text-primary size-6" aria-hidden />
        Lifebook
      </Link>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>
            <span className="text-xl">{title}</span>
          </CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
      {footer && <div className="text-muted-foreground text-sm">{footer}</div>}
    </main>
  );
}
