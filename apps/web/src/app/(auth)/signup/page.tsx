import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AuthCard } from '@/modules/auth/auth-card';
import { SIGN_UP_ENABLED } from '@/modules/auth/sign-up-enabled';
import { SignupForm } from '@/modules/auth/signup-form';

export const metadata: Metadata = { title: 'Create account' };

export default function SignupPage() {
  if (!SIGN_UP_ENABLED) notFound();
  return (
    <AuthCard
      title="Create your Lifebook"
      description="Private diaries for every part of your life."
      redirectIfSignedIn
      footer={
        <>
          Already have an account?{' '}
          <Link href="/login" className="text-primary underline underline-offset-4">
            Sign in
          </Link>
        </>
      }
    >
      <SignupForm />
    </AuthCard>
  );
}
