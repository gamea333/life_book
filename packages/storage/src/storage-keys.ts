/**
 * Object key layout (docs/SPEC.md Section 1.5): one bucket, one prefix per purpose.
 * - `inbox/`   raw uploads, plaintext, deleted after processing (lifecycle rule as a backstop)
 * - `media/`   processed media, encrypted
 * - `exports/` account exports, encrypted, short-lived
 * - `backups/` database backups, encrypted
 */
export const STORAGE_PREFIXES = ['inbox/', 'media/', 'exports/', 'backups/'] as const;

export const storageKeys = {
  inbox: (userId: string, uploadId: string) => `inbox/${userId}/${uploadId}`,
  media: (userId: string, entryId: string, name: string) => `media/${userId}/${entryId}/${name}`,
  export: (userId: string, exportId: string) => `exports/${userId}/${exportId}.zip.enc`,
  /** Every prefix that holds one user's objects, for account deletion (PRIV-3). */
  userPrefixes: (userId: string) => [`inbox/${userId}/`, `media/${userId}/`, `exports/${userId}/`],
};
