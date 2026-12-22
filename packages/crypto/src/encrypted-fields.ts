import type { EncryptedField } from './user-cipher';

/**
 * Encrypted columns used by more than one app (for example the API writes entries and the worker
 * analyses them). Both must name them identically: the names are bound into the ciphertext.
 */
export const ENTRY_FIELDS = {
  title: { table: 'entries', column: 'title_enc', purpose: 'content' },
  content: { table: 'entries', column: 'content_enc', purpose: 'content' },
  note: { table: 'entries', column: 'note_enc', purpose: 'content' },
} as const satisfies Record<string, EncryptedField>;

export const TRANSCRIPT_FIELDS = {
  text: { table: 'transcripts', column: 'text_enc', purpose: 'ai' },
  segments: { table: 'transcripts', column: 'segments_enc', purpose: 'ai' },
} as const satisfies Record<string, EncryptedField>;

export const INSIGHT_FIELDS = {
  summary: { table: 'entry_insights', column: 'summary_enc', purpose: 'ai' },
  events: { table: 'entry_insights', column: 'events_enc', purpose: 'ai' },
  entities: { table: 'entry_insights', column: 'entities_enc', purpose: 'ai' },
  metrics: { table: 'entry_insights', column: 'metrics_enc', purpose: 'ai' },
} as const satisfies Record<string, EncryptedField>;

/** Search chunks: copies of entry, transcript and summary text, bound to the chunk's id. */
export const CHUNK_FIELDS = {
  text: { table: 'chunks', column: 'text_enc', purpose: 'ai' },
} as const satisfies Record<string, EncryptedField>;

/** Daily and weekly summaries: JSON matching `summaryContentSchema`. */
export const SUMMARY_FIELDS = {
  content: { table: 'summaries', column: 'content_enc', purpose: 'ai' },
} as const satisfies Record<string, EncryptedField>;

export const DIARY_FIELDS = {
  name: { table: 'diaries', column: 'name_enc', purpose: 'content' },
} as const satisfies Record<string, EncryptedField>;

export const DEVICE_FIELDS = {
  pushToken: { table: 'devices', column: 'push_token_enc', purpose: 'content' },
} as const satisfies Record<string, EncryptedField>;
