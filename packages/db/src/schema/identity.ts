import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { bytea, citext, createdAt, id, updatedAt } from './columns';
import {
  devicePlatform,
  emailTokenPurpose,
  exportStatus,
  oauthProvider,
  userStatus,
} from './enums';

export const users = pgTable(
  'users',
  {
    id: id(),
    email: citext().notNull().unique(),
    emailVerifiedAt: timestamp({ withTimezone: true }),
    /** Null for OAuth-only accounts. */
    passwordHash: text(),
    displayName: text().notNull(),
    /** IANA timezone, e.g. Asia/Kolkata. */
    timezone: text().notNull().default('UTC'),
    locale: text().notNull().default('en'),
    status: userStatus().notNull().default('active'),
    aiConsent: boolean().notNull().default(false),
    aiConsentAt: timestamp({ withTimezone: true }),
    storageUsedBytes: bigint({ mode: 'number' }).notNull().default(0),
    /** A guest trying the live demo without signing up (DEMO-1). */
    isDemo: boolean().notNull().default(false),
    /** Guests only: sign-in stops here and the account is deleted soon after (DEMO-4). */
    demoExpiresAt: timestamp({ withTimezone: true }),
    deletedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('users_demo_expires_at')
      .on(t.demoExpiresAt)
      .where(sql`${t.isDemo}`),
  ],
);

export const oauthAccounts = pgTable(
  'oauth_accounts',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: oauthProvider().notNull(),
    providerUserId: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique('oauth_accounts_provider_user_unique').on(t.provider, t.providerUserId),
    index().on(t.userId),
  ],
);

export const devices = pgTable(
  'devices',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** e.g. "Chrome on Windows", "Pixel 8 app". */
    name: text().notNull(),
    platform: devicePlatform().notNull(),
    appVersion: text(),
    pushTokenEnc: bytea(),
    keyVersion: integer(),
    lastSeenAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId)],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    deviceId: uuid()
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    /** All tokens rotated from one login share a family; reuse revokes the family. */
    familyId: uuid().notNull(),
    /** SHA-256 of the token; the token itself is never stored. */
    tokenHash: bytea().notNull().unique('refresh_tokens_token_hash_unique'),
    parentId: uuid(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdIp: text(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.familyId), index().on(t.userId)],
);

export const emailTokens = pgTable(
  'email_tokens',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: emailTokenPurpose().notNull(),
    tokenHash: bytea().notNull().unique('email_tokens_token_hash_unique'),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    usedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId)],
);

/** Per-user DEK, wrapped by the KEK. Deleting this row crypto-shreds the account. */
export const userKeys = pgTable('user_keys', {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  wrappedDek: bytea().notNull(),
  kekVersion: integer().notNull(),
  dekVersion: integer().notNull().default(1),
  createdAt: createdAt(),
  rotatedAt: timestamp({ withTimezone: true }),
});

/**
 * Account exports (PRIV-2). The ZIP is stored encrypted under `exports/` and deleted 24 hours
 * after it is ready; one export at a time is built per user (scenario P5).
 */
export const exports = pgTable(
  'exports',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: exportStatus().notNull().default('pending'),
    storageKey: text(),
    /** Size of the ZIP the user downloads (plaintext). */
    sizeBytes: bigint({ mode: 'number' }),
    completedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.userId, t.createdAt),
    uniqueIndex('exports_one_pending_per_user')
      .on(t.userId)
      .where(sql`${t.status} = 'pending'`),
    index().on(t.status, t.expiresAt),
  ],
);
