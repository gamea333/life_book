'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SparklesIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { diaryKeys } from '../diaries/diary-queries';
import { EndDemoButton } from './end-demo-button';
import { APP_TIMEZONE } from '../pages/local-dates';

const endsAt = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: APP_TIMEZONE,
});

/** Tells a guest when the demo ends, and offers sample entries to explore (DEMO-3). */
export function GuestBanner({ demoExpiresAt }: { demoExpiresAt: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const samples = useMutation({
    mutationFn: () => api.demo.addSamples(),
    onSuccess: async ({ diaryId }) => {
      await queryClient.invalidateQueries({ queryKey: diaryKeys.all });
      router.push(`/diaries/${diaryId}`);
    },
    onError: () => {
      toast.error('Couldn’t add the sample entries. Try again.');
    },
  });

  return (
    <section
      aria-label="Demo"
      className="bg-card mb-6 flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 text-sm"
    >
      <p className="min-w-48 flex-1">
        This is your private demo. Everything in it is deleted on{' '}
        {endsAt.format(new Date(demoExpiresAt))}.
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={samples.isPending}
        onClick={() => {
          samples.mutate();
        }}
      >
        <SparklesIcon aria-hidden /> {samples.isPending ? 'Adding…' : 'Add sample entries'}
      </Button>
      <EndDemoButton size="sm" variant="ghost" />
    </section>
  );
}
