import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthCard } from '@/modules/auth/auth-card';
import { ResetPasswordForm } from '@/modules/auth/reset-password-form';

export const metadata: Metadata = { title: 'Choose a new password' };

export default function ResetPasswordPage() {
  return (
    <AuthCard title="Choose a new password">
      <Suspense>
        <ResetPasswordForm />
      </Suspense>
    </AuthCard>
  );
}
