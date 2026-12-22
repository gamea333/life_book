'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { newPasswordSchema } from '@lifebook/shared';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { applyServerFieldErrors } from '@/lib/form-errors';
import { authErrorMessage } from './error-messages';

const schema = z
  .object({ newPassword: newPasswordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, {
    error: 'Passwords do not match',
    path: ['confirm'],
  });
type Values = z.infer<typeof schema>;

export function ResetPasswordForm() {
  const token = useSearchParams().get('token');
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(schema) });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ newPassword }) => {
    setError(null);
    try {
      await api.auth.resetPassword(token ?? '', newPassword);
      setDone(true);
    } catch (e) {
      if (!applyServerFieldErrors(e, form.setError, ['newPassword'])) setError(authErrorMessage(e));
    }
  });

  if (!token) return <Alert variant="destructive">This link is missing its token.</Alert>;
  if (done) {
    return (
      <div className="grid gap-4" role="status">
        <p className="text-sm">Password changed. For your safety, every device was signed out.</p>
        <Button asChild>
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4" noValidate>
      {error && <Alert variant="destructive">{error}</Alert>}
      <FormField label="New password" error={errors.newPassword?.message}>
        <Input type="password" autoComplete="new-password" {...form.register('newPassword')} />
      </FormField>
      <FormField label="Repeat new password" error={errors.confirm?.message}>
        <Input type="password" autoComplete="new-password" {...form.register('confirm')} />
      </FormField>
      <Button type="submit" disabled={isSubmitting}>
        Set new password
      </Button>
    </form>
  );
}
