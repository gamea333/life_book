'use client';

import { isApiError } from '@lifebook/api-client';
import { MailWarningIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

/** Unverified accounts can write but not upload (scenario A2); nudge them to verify. */
export function VerifyEmailBanner({ email }: { email: string }) {
  const [sending, setSending] = useState(false);
  const resend = async () => {
    setSending(true);
    try {
      await api.auth.resendVerification();
      toast.success(`Verification link sent to ${email}`);
    } catch (error) {
      toast.error(
        isApiError(error, 'RATE_LIMITED')
          ? 'Too many emails sent. Try again later.'
          : 'Could not send the email.',
      );
    } finally {
      setSending(false);
    }
  };
  return (
    <Alert variant="warning" className="mb-6 items-center">
      <MailWarningIcon aria-hidden />
      <span className="flex-1">Verify your email to unlock voice and video entries.</span>
      <Button size="sm" variant="outline" onClick={resend} disabled={sending}>
        Resend link
      </Button>
    </Alert>
  );
}
