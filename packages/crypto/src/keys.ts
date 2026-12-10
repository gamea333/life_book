import { hkdfSync, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { decryptBlob, encryptBlob, KEY_BYTES } from './aead';

export type KeyPurpose = 'content' | 'ai' | 'media';

/**
 * Purpose subkeys derived from a user's DEK (docs/SPEC.md Section 14.2):
 * content = entries/notes/titles/diary names, ai = transcripts/insights/summaries/messages/chunks, media = files.
 * Never serializes its key bytes (logs, JSON, util.inspect). Keys are non-enumerable data properties
 * (not #private getters) so log redaction, which copies objects, cannot throw on them.
 */
export class UserDataKeys {
  declare readonly content: Buffer;
  declare readonly ai: Buffer;
  declare readonly media: Buffer;

  constructor(
    readonly dekVersion: number,
    keys: Record<KeyPurpose, Buffer>,
  ) {
    for (const purpose of ['content', 'ai', 'media'] as const) {
      Object.defineProperty(this, purpose, { value: keys[purpose], enumerable: false });
    }
  }

  toJSON(): string {
    return `[UserDataKeys v${this.dekVersion}]`;
  }

  [inspect.custom](): string {
    return this.toJSON();
  }
}

export function generateKey(): Buffer {
  return randomBytes(KEY_BYTES);
}

export function deriveUserDataKeys(dek: Uint8Array, dekVersion: number): UserDataKeys {
  const derive = (purpose: KeyPurpose) =>
    Buffer.from(hkdfSync('sha256', dek, Buffer.alloc(0), `lifebook/${purpose}/v1`, KEY_BYTES));
  return new UserDataKeys(dekVersion, {
    content: derive('content'),
    ai: derive('ai'),
    media: derive('media'),
  });
}

export interface DekContext {
  userId: string;
  dekVersion: number;
}

const dekAad = ({ userId, dekVersion }: DekContext) =>
  Buffer.from(`user-dek|${userId}|v${dekVersion}`, 'utf8');

/** Wraps a DEK with a KEK; the AAD binds it to one user and DEK version. */
export function wrapDek(kek: Uint8Array, dek: Uint8Array, context: DekContext): Buffer {
  return encryptBlob(kek, dek, dekAad(context));
}

export function unwrapDek(kek: Uint8Array, wrapped: Uint8Array, context: DekContext): Buffer {
  return decryptBlob(kek, wrapped, dekAad(context));
}
