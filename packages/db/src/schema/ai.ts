import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { bytea, createdAt, id, keyVersion, tsvector, updatedAt } from './columns';
import { diaries, entries } from './diaries';
import { chunkSource, messageRole, summaryPeriod } from './enums';
import { users } from './identity';

export const EMBEDDING_DIMENSIONS = 384;

export const transcripts = pgTable('transcripts', {
  entryId: uuid()
    .primaryKey()
    .references(() => entries.id, { onDelete: 'cascade' }),
  userId: uuid()
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  language: text(),
  textEnc: bytea().notNull(),
  /** JSON `[{ start, end, text }]`, encrypted. */
  segmentsEnc: bytea().notNull(),
  provider: text().notNull(),
  model: text().notNull(),
  editedByUser: boolean().notNull().default(false),
  keyVersion: keyVersion(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Finished pieces of a transcription in progress, one per audio chunk, so a retried job resumes
 * after the last chunk it finished. Deleted when the whole transcript is saved.
 */
export const transcriptParts = pgTable(
  'transcript_parts',
  {
    id: id(),
    entryId: uuid()
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The audio asset being transcribed; parts of another asset are never reused. */
    assetId: uuid().notNull(),
    ordinal: integer().notNull(),
    /** JSON `{ language, segments: [{ start, end, text }] }` with absolute times, encrypted. */
    resultEnc: bytea().notNull(),
    provider: text().notNull(),
    model: text().notNull(),
    keyVersion: keyVersion(),
    createdAt: createdAt(),
  },
  (t) => [unique('transcript_parts_chunk_unique').on(t.entryId, t.assetId, t.ordinal)],
);

export const entryInsights = pgTable(
  'entry_insights',
  {
    entryId: uuid()
      .primaryKey()
      .references(() => entries.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    summaryEnc: bytea(),
    eventsEnc: bytea(),
    entitiesEnc: bytea(),
    /** Diary-template metrics (e.g. a gym workout), JSON, encrypted; null when not extracted. */
    metricsEnc: bytea(),
    /** Keyed fingerprint of the text this insight was made from: unchanged text is not re-analysed. */
    sourceHash: text(),
    /** Plaintext for filtering (low sensitivity; docs/SPEC.md Section 14.6). */
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    moodScore: smallint(),
    moodLabel: text(),
    promptVersion: text(),
    model: text(),
    stale: boolean().notNull().default(false),
    keyVersion: keyVersion(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check('entry_insights_mood_score_range', sql`${t.moodScore} BETWEEN -2 AND 2`),
    index().using('gin', t.tags),
  ],
);

export const chunks = pgTable(
  'chunks',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entryId: uuid()
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    diaryId: uuid()
      .notNull()
      .references(() => diaries.id, { onDelete: 'cascade' }),
    entryDate: date({ mode: 'string' }).notNull(),
    source: chunkSource().notNull(),
    ordinal: integer().notNull(),
    textEnc: bytea().notNull(),
    startSec: real(),
    endSec: real(),
    tsv: tsvector(),
    embedding: vector({ dimensions: EMBEDDING_DIMENSIONS }),
    keyVersion: keyVersion(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.userId, t.entryId),
    index().using('hnsw', t.embedding.op('vector_cosine_ops')),
    index().using('gin', t.tsv),
  ],
);

export const summaries = pgTable(
  'summaries',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Null = summary across all diaries. */
    diaryId: uuid().references(() => diaries.id, { onDelete: 'cascade' }),
    period: summaryPeriod().notNull(),
    periodStart: date({ mode: 'string' }).notNull(),
    periodEnd: date({ mode: 'string' }).notNull(),
    /** Null until first generated. */
    contentEnc: bytea(),
    sourceEntryIds: uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    stale: boolean().notNull().default(true),
    promptVersion: text(),
    model: text(),
    keyVersion: integer(),
    generatedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('summaries_period_unique')
      .on(t.userId, t.diaryId, t.period, t.periodStart)
      .nullsNotDistinct(),
  ],
);

export interface AskScope {
  diaryIds?: string[];
  from?: string;
  to?: string;
}

export interface Citation {
  n: number;
  entryId: string;
  diaryId: string;
  entryDate: string;
  startSec?: number;
}

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    titleEnc: bytea(),
    scope: jsonb().$type<AskScope>().notNull().default({}),
    keyVersion: keyVersion(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

export const messages = pgTable(
  'messages',
  {
    id: id(),
    conversationId: uuid()
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: messageRole().notNull(),
    contentEnc: bytea().notNull(),
    /** References only (ids, dates, offsets) — never content. */
    citations: jsonb().$type<Citation[]>().notNull().default([]),
    tokensIn: integer(),
    tokensOut: integer(),
    keyVersion: keyVersion(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.conversationId, t.createdAt)],
);
