import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AuthCard } from '@/modules/auth/auth-card';
import { FinishGoogleSignIn } from '@/modules/auth/finish-google-sign-in';
import { GOOGLE_SIGN_IN_ENABLED } from '@/modules/auth/google-sign-in';

export const metadata: Metadata = { title: 'Sign in with Google' };

export default function GoogleReturnPage() {
  if (!GOOGLE_SIGN_IN_ENABLED) notFound();
  return (
    <AuthCard title="Sign in with Google">
      <Suspense>
        <FinishGoogleSignIn />
      </Suspense>
    </AuthCard>
  );
}
