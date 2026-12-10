import { sql } from 'drizzle-orm';
import {
  bigint,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { createdAt } from './columns';
import { aiPurpose, auditActor, syncOp } from './enums';
import { users } from './identity';

const serialId = () => bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();

/** Transactional outbox: written with the domain change, relayed to BullMQ. Payload holds ids only. */
export const outbox = pgTable(
  'outbox',
  {
    id: serialId(),
    aggregateType: text().notNull(),
    aggregateId: uuid().notNull(),
    eventType: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
    publishedAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
  },
  (t) => [
    index('outbox_unpublished_idx')
      .on(t.id)
      .where(sql`${t.publishedAt} IS NULL`),
  ],
);

export const jobsLog = pgTable(
  'jobs_log',
  {
    id: serialId(),
    jobName: text().notNull(),
    entityId: uuid(),
    status: text().notNull(),
    attempt: integer().notNull(),
    durationMs: integer(),
    errorCode: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.jobName, t.createdAt)],
);

export const aiUsage = pgTable(
  'ai_usage',
  {
    id: serialId(),
    /** Null for system-level usage (e.g. demo). */
    userId: uuid().references(() => users.id, { onDelete: 'set null' }),
    provider: text().notNull(),
    model: text().notNull(),
    purpose: aiPurpose().notNull(),
    requests: integer().notNull().default(0),
    tokensIn: integer().notNull().default(0),
    tokensOut: integer().notNull().default(0),
    audioSeconds: integer().notNull().default(0),
    day: date({ mode: 'string' }).notNull(),
  },
  (t) => [
    unique('ai_usage_daily_unique')
      .on(t.userId, t.provider, t.model, t.purpose, t.day)
      .nullsNotDistinct(),
  ],
);

/** Security audit trail. No FK to users: records must outlive account deletion. */
export const auditLog = pgTable(
  'audit_log',
  {
    id: serialId(),
    userId: uuid(),
    actor: auditActor().notNull(),
    action: text().notNull(),
    targetType: text(),
    targetId: text(),
    ip: text(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.createdAt)],
);

/** Change feed for offline clients; `id` is the sync cursor. */
export const syncChanges = pgTable(
  'sync_changes',
  {
    id: serialId(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    entityType: text().notNull(),
    entityId: uuid().notNull(),
    op: syncOp().notNull(),
    changedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.userId, t.id)],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    key: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    requestHash: text().notNull(),
    responseStatus: integer().notNull(),
    responseBody: jsonb(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] }), index().on(t.createdAt)],
);
