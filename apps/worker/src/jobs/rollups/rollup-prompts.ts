import { definePrompt } from '@lifebook/ai-gateway';
import { z } from 'zod';

const clip = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const list = (max: number, length: number) =>
  z
    .array(z.string())
    .nullish()
    .transform((items) =>
      (items ?? [])
        .map((s) => s.trim().slice(0, max))
        .filter(Boolean)
        .slice(0, length),
    );

/** One analysed entry of the day, as the daily prompt sees it (insights only, never raw text). */
export interface DayItem {
  summary: string;
  events: string[];
  mood: string | null;
  tags: string[];
}

/** One day of the week, as the weekly prompt sees it (daily summaries only). */
export interface WeekDay {
  date: string;
  summary: string;
  highlights: string[];
}

const LANGUAGE =
  'Write in the language the notes are written in (Hinglish stays Hinglish). Use only facts ' +
  'in the notes; never invent.';

/** `daily_summary@v1` (Section 15.4): the day's entry insights become one short summary. */
export const dailySummaryPrompt = definePrompt({
  id: 'daily_summary',
  version: 'v1',
  purpose: 'rollup',
  system:
    'You summarise one day of a personal diary from notes on its entries. Reply with JSON only: ' +
    '{"summary":string (2-4 sentences, first person),"highlights":[string] (at most 5)}. ' +
    LANGUAGE,
  render: (items: DayItem[]) =>
    items
      .map((item, i) => {
        const lines = [`### Entry ${String(i + 1)}`, item.summary];
        if (item.events.length > 0) lines.push(`Events: ${item.events.join('; ')}`);
        if (item.mood) lines.push(`Mood: ${item.mood}`);
        if (item.tags.length > 0) lines.push(`Tags: ${item.tags.join(', ')}`);
        return lines.join('\n');
      })
      .join('\n\n'),
  output: z.object({ summary: clip(1_500), highlights: list(300, 5) }),
  maxOutputTokens: 300,
  fixture: (items: DayItem[]) => ({
    summary: items.map((item) => item.summary).join(' '),
    highlights: items.flatMap((item) => item.events).slice(0, 5),
  }),
});

/** `weekly_summary@v1` (Section 15.4): built from daily summaries only, never from entries. */
export const weeklySummaryPrompt = definePrompt({
  id: 'weekly_summary',
  version: 'v1',
  purpose: 'rollup',
  system:
    'You summarise one week of a personal diary from its daily summaries. Reply with JSON only: ' +
    '{"summary":string (3-5 sentences, first person),"themes":[string],"wins":[string],' +
    '"struggles":[string]} with at most 5 items per list. ' +
    LANGUAGE,
  render: (days: WeekDay[]) =>
    days
      .map((day) => {
        const highlights =
          day.highlights.length > 0 ? `\nHighlights: ${day.highlights.join('; ')}` : '';
        return `### ${day.date}\n${day.summary}${highlights}`;
      })
      .join('\n\n'),
  output: z.object({
    summary: clip(2_000),
    themes: list(200, 5),
    wins: list(300, 5),
    struggles: list(300, 5),
  }),
  maxOutputTokens: 450,
  fixture: (days: WeekDay[]) => ({
    summary: days.map((day) => day.summary).join(' '),
    themes: [],
    wins: days.flatMap((day) => day.highlights).slice(0, 5),
    struggles: [],
  }),
});
