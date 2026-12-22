'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { loginRequestSchema } from '@lifebook/shared';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { authErrorMessage } from './error-messages';
import { GoogleButton } from './google-button';
import { GOOGLE_SIGN_IN_ENABLED } from './google-sign-in';
import { OrDivider } from './or-divider';
import { SIGN_UP_ENABLED } from './sign-up-enabled';
import { useBotCheck } from './use-bot-check';
import { useSession } from './use-session';

const schema = loginRequestSchema.omit({ device: true, turnstileToken: true });
type LoginValues = z.infer<typeof schema>;

/** Only same-app paths are followed after sign-in (no open redirects). */
function safeNext(next: string | null): string {
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/diaries';
}

export function LoginForm() {
  const { login } = useSession();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));
  const botCheck = useBotCheck();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<LoginValues>({ resolver: zodResolver(schema) });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await login({ ...values, ...(await botCheck.token()) });
      router.replace(next);
    } catch (e) {
      setError(authErrorMessage(e));
    }
  });

  // Without email sign-up nobody has a password here.
  if (GOOGLE_SIGN_IN_ENABLED && !SIGN_UP_ENABLED) return <GoogleButton next={next} />;

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4" noValidate>
      {GOOGLE_SIGN_IN_ENABLED && (
        <>
          <GoogleButton next={next} />
          <OrDivider />
        </>
      )}
      {error && <Alert variant="destructive">{error}</Alert>}
      <FormField label="Email" error={errors.email?.message}>
        <Input type="email" autoComplete="email" {...form.register('email')} />
      </FormField>
      <FormField label="Password" error={errors.password?.message}>
        <Input type="password" autoComplete="current-password" {...form.register('password')} />
      </FormField>
      <div className="-mt-2 text-right text-sm">
        <Link href="/forgot-password" className="text-primary hover:underline">
          Forgot password?
        </Link>
      </div>
      {botCheck.widget}
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
