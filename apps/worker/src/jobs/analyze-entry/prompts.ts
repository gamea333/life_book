import { definePrompt } from '@lifebook/ai-gateway';
import { entryInsightSchema, type EntryInsight } from '@lifebook/shared';
import { z } from 'zod';
import { firstSentence } from './analysis-text';

/** Diary templates whose entries carry numbers worth charting later (v2). */
const TEMPLATE_HINTS: Partial<Record<string, string>> = {
  gym: 'Gym diary. Put workout data in "metrics": {"exercises":[{"name":string,"sets":number|null,"reps":number|null,"weightKg":number|null}],"durationMinutes":number|null}.',
  travel: 'Travel diary. Mention places visited in entities.places.',
  startup: 'Startup diary. Put companies, products and projects in entities.projects.',
  learning: 'Learning diary. Tag the topics learned.',
};

export function templateHint(template: string): string | null {
  return TEMPLATE_HINTS[template] ?? null;
}

const clip = (max: number) => z.string().transform((s) => s.trim().slice(0, max));
const list = <T extends z.ZodType>(item: T, max: number) =>
  z
    .array(item)
    .nullish()
    .transform((items) => (items ?? []).slice(0, max));

/**
 * The model's view of one insight, tolerant of small slips (extra tags, missing lists, long
 * strings) so they are trimmed instead of costing a repair call. The result always satisfies
 * entryInsightSchema.
 */
const modelInsightSchema = z
  .object({
    ref: z.string(),
    summary: clip(1_000),
    events: list(
      z.object({ time: z.string().nullish(), description: clip(300) }).transform((e) => ({
        time: e.time ? e.time.trim().slice(0, 40) : null,
        description: e.description,
      })),
      15,
    ),
    mood: z
      .object({
        score: z.coerce.number().transform((n) => Math.max(-2, Math.min(2, Math.round(n)))),
        label: clip(40),
      })
      .nullish()
      .transform((m) => m ?? null),
    tags: list(z.string(), 30).transform((tags) =>
      [...new Set(tags.map((t) => t.trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(
        0,
        10,
      ),
    ),
    entities: z
      .object({
        people: list(clip(80), 20),
        places: list(clip(80), 20),
        projects: list(clip(80), 20),
      })
      .partial()
      .nullish()
      .transform((e) => ({
        people: e?.people ?? [],
        places: e?.places ?? [],
        projects: e?.projects ?? [],
      })),
    metrics: z
      .record(z.string(), z.unknown())
      .nullish()
      .transform((m) => m ?? null),
  })
  .pipe(entryInsightSchema.extend({ ref: z.string() }));

export interface AnalyzeInput {
  /** Template hint for the diary, if it has one. */
  hint: string | null;
  /** `ref` is a short label (e1, e2…), never an id: ids mean nothing to the model. */
  entries: { ref: string; text: string }[];
}

/** `analyze_entry@v1` (Section 15.4): one JSON call extracts everything for up to 5 entries. */
export const analyzeEntryPrompt = definePrompt({
  id: 'analyze_entry',
  version: 'v1',
  purpose: 'analyze',
  system:
    'You analyse personal diary entries. Reply with JSON only: {"results":[{"ref":string,' +
    '"summary":string,"events":[{"time":string|null,"description":string}],' +
    '"mood":{"score":-2..2,"label":string}|null,"tags":[string],' +
    '"entities":{"people":[string],"places":[string],"projects":[string]},"metrics":object|null}]}. ' +
    "One result per entry, same ref. Summary: 1-3 sentences, first person, in the entry's language. " +
    'Tags: up to 8, lowercase. Use only facts in the entry; never invent.',
  render: ({ hint, entries }: AnalyzeInput) =>
    [hint, ...entries.map((e) => `### ${e.ref}\n${e.text}`)].filter(Boolean).join('\n\n'),
  output: z.object({ results: z.array(modelInsightSchema) }),
  maxOutputTokens: ({ entries }: AnalyzeInput) => 450 * entries.length,
  fixture: ({ entries, hint }: AnalyzeInput) => ({
    results: entries.map((e) => ({
      ref: e.ref,
      summary: firstSentence(e.text),
      events: [{ time: null, description: firstSentence(e.text, 100) }],
      mood: { score: 1, label: 'content' },
      tags: ['daily-life'],
      entities: { people: [], places: [], projects: [] },
      metrics: hint?.startsWith('Gym') ? { exercises: [], durationMinutes: null } : null,
    })),
  }),
});

export const condensedPartSchema = z.object({
  summary: clip(1_200),
  events: list(clip(200), 20),
});

/** Map step for long recordings: shrinks one part to notes the final analysis reads. */
export const condensePartPrompt = definePrompt({
  id: 'condense_part',
  version: 'v1',
  purpose: 'analyze',
  system:
    'You condense one part of a long diary recording. Reply with JSON only: ' +
    '{"summary":string (at most 120 words, first person),"events":[string]}. Keep names, places, ' +
    'numbers and feelings. Use only facts in the text.',
  render: (part: string) => part,
  output: condensedPartSchema,
  maxOutputTokens: 400,
  fixture: (part: string) => ({ summary: firstSentence(part), events: [] }),
});

export type ModelInsight = EntryInsight & { ref: string };
