'use client';

import type { AiQuotaAction } from '@lifebook/shared';
import { Skeleton } from '@/components/ui/skeleton';
import { useAiQuota } from '../entries/entry-queries';
import { APP_TIMEZONE } from '../pages/local-dates';

const ACTION_LABELS: Record<AiQuotaAction, string> = {
  ask: 'Questions to your diaries',
  reanalyze: 'Entries analysed again',
  regenerate_summary: 'Summaries rewritten',
  audio_minutes: 'Minutes of voice transcribed',
  video_minutes: 'Minutes of video transcribed',
};

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: APP_TIMEZONE,
});

/** Today's AI allowance: what has been used and what is left. */
export function UsageSection() {
  const quota = useAiQuota();
  if (!quota.data) return <Skeleton className="h-24 w-full" />;
  return (
    <div className="grid gap-3">
      <ul className="grid gap-3">
        {quota.data.quotas.map((q) => (
          <li key={q.action} className="grid gap-1">
            <div className="flex justify-between text-sm">
              <span>{ACTION_LABELS[q.action]}</span>
              <span className="text-muted-foreground">
                {q.used} of {q.limit}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={ACTION_LABELS[q.action]}
              aria-valuemin={0}
              aria-valuemax={q.limit}
              aria-valuenow={q.used}
              className="bg-muted h-1.5 overflow-hidden rounded-full"
            >
              <div
                className="bg-primary h-full"
                style={{
                  width: `${String(q.limit ? Math.min(100, (q.used / q.limit) * 100) : 0)}%`,
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">
        Resets at {timeFormat.format(new Date(quota.data.resetsAt))}.
      </p>
    </div>
  );
}
