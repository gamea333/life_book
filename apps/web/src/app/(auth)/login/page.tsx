import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { AuthCard } from '@/modules/auth/auth-card';
import { GUEST_DEMO_ENABLED } from '@/modules/guest/guest-demo-enabled';
import { LoginForm } from '@/modules/auth/login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <AuthCard
      title="Welcome back"
      description="Sign in to your diaries."
      redirectIfSignedIn
      footer={
        <>
          New to Lifebook?{' '}
          <Link href="/signup" className="text-primary underline underline-offset-4">
            Create an account
          </Link>
          {GUEST_DEMO_ENABLED && (
            <>
              {' '}
              or{' '}
              <Link href="/try" className="text-primary underline underline-offset-4">
                try it free
              </Link>
            </>
          )}
        </>
      }
    >
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthCard>
  );
}
