'use client';

import type { DayPageResponse } from '@lifebook/shared';
import { SparklesIcon } from 'lucide-react';
import { useState } from 'react';
import { RegenerateButton } from './regenerate-button';
import { moodWord } from './summary-queries';

interface DailySummaryCardProps {
  diaryId: string;
  date: string;
  summary: DayPageResponse['summary'];
}

/**
 * The day's summary (AI-2) above its entries. Marked out of date once an entry changes; it is
 * rewritten overnight, or now on request. Give it `key={summary?.generatedAt}` so a new summary
 * clears the "being written" state.
 */
export function DailySummaryCard({ diaryId, date, summary }: DailySummaryCardProps) {
  const request = { diaryId, period: 'day' as const, periodStart: date };
  const content = summary?.content;
  // Set once a rewrite is queued; the live `summary.ready` event brings the result.
  const [requested, setRequested] = useState(false);

  return (
    <section
      aria-labelledby="day-summary"
      className="bg-paper-ink/5 text-paper-ink mb-6 grid gap-2 rounded-lg px-4 py-3 font-sans text-sm leading-relaxed"
    >
      <h2
        id="day-summary"
        className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide opacity-70"
      >
        <SparklesIcon className="size-3.5" aria-hidden /> Summary of the day
      </h2>
      {content?.period === 'day' ? (
        <>
          <p>{content.summary}</p>
          {content.highlights.length > 0 && (
            <ul className="list-disc pl-5">
              {content.highlights.map((highlight) => (
                <li key={highlight}>{highlight}</li>
              ))}
            </ul>
          )}
          {content.mood !== null && (
            <p className="text-xs opacity-70">Mood: {moodWord(content.mood)}</p>
          )}
        </>
      ) : (
        <p className="opacity-70">
          {requested
            ? 'Being written… It appears here when it’s ready.'
            : 'No summary yet. It’s written overnight, after the day ends.'}
        </p>
      )}
      {summary?.stale && content && (
        <p role="status" className="text-xs font-medium text-amber-700 dark:text-amber-400">
          {requested
            ? 'Being rewritten…'
            : 'Out of date: entries changed since this was written. It’s rewritten overnight.'}
        </p>
      )}
      {(!content || summary.stale) && !requested && (
        <RegenerateButton
          request={request}
          label={content ? 'Rewrite now' : 'Summarise now'}
          onQueued={() => {
            setRequested(true);
          }}
        />
      )}
    </section>
  );
}
