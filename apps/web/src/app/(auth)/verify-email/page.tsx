import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthCard } from '@/modules/auth/auth-card';
import { VerifyEmailStatus } from '@/modules/auth/verify-email-status';

export const metadata: Metadata = { title: 'Verify email' };

export default function VerifyEmailPage() {
  return (
    <AuthCard title="Verify your email">
      <Suspense>
        <VerifyEmailStatus />
      </Suspense>
    </AuthCard>
  );
}
