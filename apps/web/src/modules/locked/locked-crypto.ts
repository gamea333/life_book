import type { DiaryLock, EntryResponse, LockDiaryRequest, TiptapDoc } from '@lifebook/shared';

/**
 * Client-side encryption for locked diaries (docs/SPEC.md Section 14.7). The passphrase and the
 * key it derives stay on this device; the server gets Argon2id settings, a verifier and sealed
 * entries. libsodium is loaded only when a locked diary is used.
 */
const crypto = () => import('@lifebook/crypto/client');

/** A known value sealed with the diary key: opening it proves the passphrase is right. */
const VERIFIER = 'lifebook-lock-check';
const diaryContext = (diaryId: string) => `diary:${diaryId}`;
const entryContext = (entryId: string) => `entry:${entryId}`;

/** Shortest passphrase accepted; there is no way to reset a forgotten one. */
export const MIN_PASSPHRASE_LENGTH = 10;

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  // In slices: spreading a whole entry into one call would exceed the argument limit.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export class WrongPassphraseError extends Error {
  constructor() {
    super('That passphrase doesn’t open this diary');
  }
}

/** Derives a new diary key and the lock request for it. */
export async function createLock(
  diaryId: string,
  passphrase: string,
  version: number,
): Promise<{ key: Uint8Array; request: LockDiaryRequest }> {
  const { createLockParams, deriveLockedDiaryKey, encryptLocked } = await crypto();
  const params = await createLockParams();
  const key = await deriveLockedDiaryKey(passphrase, params);
  const verifier = await encryptLocked(key, VERIFIER, diaryContext(diaryId));
  return {
    key,
    request: {
      algorithm: 'argon2id',
      salt: toBase64(params.salt),
      opsLimit: params.opsLimit,
      memLimit: params.memLimit,
      verifier: toBase64(verifier),
      version,
    },
  };
}

/** The diary key for a passphrase; throws WrongPassphraseError if it is not the right one. */
export async function unlockDiary(
  diaryId: string,
  lock: DiaryLock,
  passphrase: string,
): Promise<Uint8Array> {
  const { decryptLocked, deriveLockedDiaryKey } = await crypto();
  const key = await deriveLockedDiaryKey(passphrase, {
    algorithm: lock.algorithm,
    salt: fromBase64(lock.salt),
    opsLimit: lock.opsLimit,
    memLimit: lock.memLimit,
  });
  try {
    await decryptLocked(key, fromBase64(lock.verifier), diaryContext(diaryId));
  } catch {
    throw new WrongPassphraseError();
  }
  return key;
}

interface SealedEntry {
  title: string | null;
  content: TiptapDoc;
}

/** Seals an entry's title and text for `PUT /entries/{id}/locked`, as base64. */
export async function sealEntry(
  key: Uint8Array,
  entryId: string,
  entry: SealedEntry,
): Promise<string> {
  const { encryptLocked } = await crypto();
  return toBase64(await encryptLocked(key, JSON.stringify(entry), entryContext(entryId)));
}

/** A locked entry with its title and content opened on this device. */
export async function openEntry(key: Uint8Array, entry: EntryResponse): Promise<EntryResponse> {
  if (entry.lockedContent === null) return entry;
  const { decryptLocked } = await crypto();
  const plain = await decryptLocked(key, fromBase64(entry.lockedContent), entryContext(entry.id));
  const opened = JSON.parse(new TextDecoder().decode(plain)) as SealedEntry;
  return { ...entry, title: opened.title, content: opened.content };
}
