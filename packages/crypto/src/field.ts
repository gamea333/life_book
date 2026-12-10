import { decryptBlob, encryptBlob } from './aead';

/** Identifies exactly where a ciphertext lives; bound as AAD so it cannot be moved to another row/user. */
export interface FieldContext {
  table: string;
  column: string;
  rowId: string;
  userId: string;
}

function fieldAad({ table, column, rowId, userId }: FieldContext): Buffer {
  const parts = [table, column, rowId, userId];
  if (parts.some((part) => part.length === 0 || part.includes('|'))) {
    throw new TypeError('FieldContext parts must be non-empty and must not contain "|"');
  }
  return Buffer.from(parts.join('|'), 'utf8');
}

export function encryptField(
  key: Uint8Array,
  plaintext: Uint8Array | string,
  context: FieldContext,
): Buffer {
  const bytes = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf8') : plaintext;
  return encryptBlob(key, bytes, fieldAad(context));
}

export function decryptField(
  key: Uint8Array,
  ciphertext: Uint8Array,
  context: FieldContext,
): Buffer {
  return decryptBlob(key, ciphertext, fieldAad(context));
}

export function decryptFieldText(
  key: Uint8Array,
  ciphertext: Uint8Array,
  context: FieldContext,
): string {
  return decryptField(key, ciphertext, context).toString('utf8');
}

export function encryptJson(key: Uint8Array, value: unknown, context: FieldContext): Buffer {
  return encryptField(key, JSON.stringify(value), context);
}

/** Returns `unknown`: callers validate the shape (e.g. with the Zod schema from @lifebook/shared). */
export function decryptJson(
  key: Uint8Array,
  ciphertext: Uint8Array,
  context: FieldContext,
): unknown {
  return JSON.parse(decryptFieldText(key, ciphertext, context));
}
