import type { EncryptedField } from '@lifebook/crypto';

/** Encrypted columns written and read only by the API's Ask feature. */
export const CONVERSATION_FIELDS = {
  title: { table: 'conversations', column: 'title_enc', purpose: 'ai' },
} as const satisfies Record<string, EncryptedField>;

export const MESSAGE_FIELDS = {
  content: { table: 'messages', column: 'content_enc', purpose: 'ai' },
} as const satisfies Record<string, EncryptedField>;

/** Cached answers in Redis, bound to their cache key. */
export const ASK_CACHE_FIELD = {
  table: 'ask_cache',
  column: 'answer',
  purpose: 'ai',
} as const satisfies EncryptedField;
