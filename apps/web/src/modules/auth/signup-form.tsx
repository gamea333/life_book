'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerRequestSchema } from '@lifebook/shared';
import { MailCheckIcon } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { api } from '@/lib/api';
import { applyServerFieldErrors } from '@/lib/form-errors';
import { authErrorMessage } from './error-messages';
import { GoogleButton } from './google-button';
import { GOOGLE_SIGN_IN_ENABLED } from './google-sign-in';
import { OrDivider } from './or-divider';
import { useBotCheck } from './use-bot-check';
import { APP_TIMEZONE } from '../pages/local-dates';

const schema = registerRequestSchema.omit({ timezone: true, turnstileToken: true });
type SignupValues = z.infer<typeof schema>;
const FIELDS = ['displayName', 'email', 'password'] as const;

export function SignupForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const botCheck = useBotCheck();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<SignupValues>({ resolver: zodResolver(schema) });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await api.auth.register({
        ...values,
        timezone: APP_TIMEZONE,
        ...(await botCheck.token()),
      });
      setSentTo(values.email);
    } catch (e) {
      if (!applyServerFieldErrors(e, form.setError, FIELDS)) setError(authErrorMessage(e));
    }
  });

  if (sentTo) {
    return (
      <div className="grid gap-3 text-sm" role="status">
        <MailCheckIcon className="text-primary size-8" aria-hidden />
        <p className="text-base font-medium">Check your email</p>
        <p className="text-muted-foreground">
          We sent a link to <strong className="text-foreground">{sentTo}</strong>. Open it to verify
          your address, then sign in.
        </p>
      </div>
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4" noValidate>
      {GOOGLE_SIGN_IN_ENABLED && (
        <>
          <GoogleButton />
          <OrDivider />
        </>
      )}
      {error && <Alert variant="destructive">{error}</Alert>}
      <FormField label="Your name" error={errors.displayName?.message}>
        <Input autoComplete="name" {...form.register('displayName')} />
      </FormField>
      <FormField label="Email" error={errors.email?.message}>
        <Input type="email" autoComplete="email" {...form.register('email')} />
      </FormField>
      <FormField
        label="Password"
        error={errors.password?.message}
        hint="At least 10 characters. A short phrase works well."
      >
        <Input type="password" autoComplete="new-password" {...form.register('password')} />
      </FormField>
      {botCheck.widget}
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Creating account…' : 'Create account'}
      </Button>
    </form>
  );
}
