import { z } from 'zod';

export const insightEventSchema = z.object({
  /** When it happened, as said in the entry ("morning", "7 pm"); null if not said. */
  time: z.string().max(40).nullable(),
  description: z.string().max(300),
});

export const insightMoodSchema = z.object({
  /** -2 (very negative) … 2 (very positive). */
  score: z.number().int().min(-2).max(2),
  label: z.string().max(40),
});

export const insightEntitiesSchema = z.object({
  people: z.array(z.string().max(80)).max(20),
  places: z.array(z.string().max(80)).max(20),
  projects: z.array(z.string().max(80)).max(20),
});

/** What analysis extracts from one entry (docs/SPEC.md Section 15.4, `analyze_entry`). */
export const entryInsightSchema = z.object({
  summary: z.string().max(1_000),
  events: z.array(insightEventSchema).max(15),
  mood: insightMoodSchema.nullable(),
  tags: z.array(z.string().max(40)).max(10),
  entities: insightEntitiesSchema,
  /** Diary-template numbers, e.g. a gym workout; null when the template has none. */
  metrics: z.record(z.string(), z.unknown()).nullable(),
});
export type EntryInsight = z.infer<typeof entryInsightSchema>;
