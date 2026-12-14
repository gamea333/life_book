import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { bytea, createdAt, id, keyVersion, updatedAt } from './columns';
import { diaryTemplate, entryStatus, entryType, mediaKind, uploadStatus } from './enums';
import { users } from './identity';

export interface DiaryTheme {
  font?: string | undefined;
  paper?: string | undefined;
  lines?: 'lined' | 'dotted' | 'blank' | undefined;
}

export interface LockKdfParams {
  algorithm: 'argon2id';
  opsLimit: number;
  memLimit: number;
}

export const diaries = pgTable(
  'diaries',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    nameEnc: bytea().notNull(),
    icon: text(),
    color: text(),
    template: diaryTemplate().notNull().default('custom'),
    theme: jsonb().$type<DiaryTheme>().notNull().default({}),
    sortOrder: integer().notNull().default(0),
    aiEnabled: boolean().notNull().default(true),
    locked: boolean().notNull().default(false),
    lockSalt: bytea(),
    lockKdfParams: jsonb().$type<LockKdfParams>(),
    /** A known value sealed with the diary key, so a client can tell a wrong passphrase at once. */
    lockVerifier: bytea(),
    keyVersion: keyVersion(),
    version: integer().notNull().default(1),
    archivedAt: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.userId, t.sortOrder)],
);

export const entries = pgTable(
  'entries',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    diaryId: uuid()
      .notNull()
      .references(() => diaries.id, { onDelete: 'cascade' }),
    /** The user's local calendar date at capture time (client-provided). */
    entryDate: date({ mode: 'string' }).notNull(),
    recordedAt: timestamp({ withTimezone: true }).notNull(),
    tzOffsetMinutes: smallint().notNull(),
    type: entryType().notNull(),
    titleEnc: bytea(),
    /** Tiptap JSON document, encrypted. */
    contentEnc: bytea(),
    noteEnc: bytea(),
    /**
     * Locked diaries only: the entry (title and content) sealed on the client with the diary key
     * (docs/SPEC.md Section 14.7). The server cannot read it and runs no pipeline on it.
     */
    lockedContent: bytea(),
    status: entryStatus().notNull().default('DRAFT'),
    failureCode: text(),
    failureDetail: text(),
    attempts: integer().notNull().default(0),
    /** Set while AI work is deferred because provider quota is exhausted. */
    aiDeferredUntil: timestamp({ withTimezone: true }),
    durationSeconds: integer(),
    wordCount: integer(),
    contentHash: text(),
    keyVersion: keyVersion(),
    version: integer().notNull().default(1),
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.userId, t.diaryId, t.entryDate),
    index().on(t.userId, t.updatedAt),
    // The stuck-entry reaper scans entries in a background step by age.
    index('entries_processing_idx')
      .on(t.updatedAt)
      .where(
        sql`${t.status} IN ('UPLOADED', 'PROCESSING_MEDIA', 'TRANSCRIBING', 'ANALYZING', 'EMBEDDING')`,
      ),
  ],
);

export const mediaAssets = pgTable(
  'media_assets',
  {
    id: id(),
    entryId: uuid()
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: mediaKind().notNull(),
    storageKey: text().notNull(),
    mime: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    durationSeconds: real(),
    width: integer(),
    height: integer(),
    encrypted: boolean().notNull().default(true),
    chunkSize: integer(),
    /** SHA-256 of the plaintext, for de-duplication. */
    sha256: text(),
    keyVersion: integer(),
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.entryId), index().on(t.userId)],
);

export const uploads = pgTable(
  'uploads',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entryId: uuid()
      .notNull()
      .references(() => entries.id, { onDelete: 'cascade' }),
    storageKey: text().notNull(),
    s3UploadId: text().notNull(),
    mime: text().notNull(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    sha256: text(),
    partSize: integer().notNull(),
    status: uploadStatus().notNull().default('initiated'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.userId),
    index().on(t.status, t.expiresAt),
    // One upload in progress per entry: a retried init resumes it instead of starting another.
    uniqueIndex('uploads_one_active_per_entry')
      .on(t.entryId)
      .where(sql`${t.status} = 'initiated'`),
  ],
);
