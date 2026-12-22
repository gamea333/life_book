'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { forgotPasswordRequestSchema } from '@lifebook/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useBotCheck } from './use-bot-check';
import { authErrorMessage } from './error-messages';

type Values = z.infer<typeof forgotPasswordRequestSchema>;

export function ForgotPasswordForm() {
  const [sent, setSent] = useState(false);
  const botCheck = useBotCheck();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<Values>({ resolver: zodResolver(forgotPasswordRequestSchema) });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setError(null);
    try {
      await api.auth.forgotPassword({ email, ...(await botCheck.token()) });
      setSent(true);
    } catch (e) {
      setError(authErrorMessage(e));
    }
  });

  if (sent) {
    return (
      <p role="status" className="text-sm">
        If an account exists for that email, a reset link is on its way. It expires in 30 minutes.
      </p>
    );
  }
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4" noValidate>
      {error && <Alert variant="destructive">{error}</Alert>}
      <FormField label="Email" error={errors.email?.message}>
        <Input type="email" autoComplete="email" {...form.register('email')} />
      </FormField>
      {botCheck.widget}
      <Button type="submit" disabled={isSubmitting}>
        Send reset link
      </Button>
    </form>
  );
}
