import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { AuthCard } from '@/modules/auth/auth-card';
import { ACCOUNTS_ENABLED } from '@/modules/auth/sign-up-enabled';
import { GUEST_DEMO_ENABLED } from '@/modules/guest/guest-demo-enabled';
import { StartDemoForm } from '@/modules/guest/start-demo-form';

export const metadata: Metadata = { title: 'Try Lifebook' };

export default function TryPage() {
  if (!GUEST_DEMO_ENABLED) notFound();
  return (
    <AuthCard
      title="Try Lifebook"
      description="Your own empty diary for a day. No sign-up."
      redirectIfSignedIn
      footer={
        ACCOUNTS_ENABLED && (
          <>
            Already have an account?{' '}
            <Link href="/login" className="text-primary underline underline-offset-4">
              Sign in
            </Link>
          </>
        )
      }
    >
      <Suspense>
        <StartDemoForm />
      </Suspense>
    </AuthCard>
  );
}
