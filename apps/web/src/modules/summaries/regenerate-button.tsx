'use client';

import type { RegenerateSummaryRequest } from '@lifebook/shared';
import { RefreshCwIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAiQuota } from '../entries/entry-queries';
import { regenerateError, useRegenerateSummary } from './summary-queries';

/** Rebuild a summary now, showing how many rewrites are left today (AI-7). */
export function RegenerateButton({
  request,
  label,
  onQueued,
}: {
  request: RegenerateSummaryRequest;
  label: string;
  onQueued?: () => void;
}) {
  const regenerate = useRegenerateSummary();
  const quota = useAiQuota();
  const left = quota.data?.quotas.find((q) => q.action === 'regenerate_summary');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={regenerate.isPending || left?.remaining === 0}
        onClick={() => {
          regenerate.mutate(request, {
            onSuccess: ({ remaining }) => {
              onQueued?.();
              toast.success(`Writing the summary · ${String(remaining)} rewrites left today`);
            },
            onError: (error) => toast.error(regenerateError(error)),
          });
        }}
      >
        <RefreshCwIcon /> {label}
      </Button>
      {left && (
        <span className="text-muted-foreground text-xs">
          {left.remaining} of {left.limit} left today
        </span>
      )}
    </div>
  );
}
