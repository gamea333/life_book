import type { EncryptedField } from './user-cipher';

/**
 * Encrypted columns written by one app and read by another (the worker writes transcripts, the
 * API reads and corrects them). Both must name them identically: the names are bound into the
 * ciphertext.
 */
export const TRANSCRIPT_FIELDS = {
  text: { table: 'transcripts', column: 'text_enc', purpose: 'ai' },
  segments: { table: 'transcripts', column: 'segments_enc', purpose: 'ai' },
} as const satisfies Record<string, EncryptedField>;
