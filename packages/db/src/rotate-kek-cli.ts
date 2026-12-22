/**
 * `pnpm --filter @lifebook/db rotate-kek`: re-wraps every user's key with the current master key
 * (docs/runbooks/rotate-master-key.md). Needs DATABASE_OWNER_URL, KEK_CURRENT_VERSION and every
 * KEK still in use. Safe to stop and run again.
 */
import { KeyService, loadKeyringFromEnv } from '@lifebook/crypto';
import { createDatabase } from './client';
import { countKeysNotOnKek, createUserKeyLoader, rewrapAllUserKeys } from './user-keys';

const url = process.env.DATABASE_OWNER_URL;
if (!url) {
  console.error('DATABASE_OWNER_URL is required to rotate the master key');
  process.exit(1);
}
const keyring = loadKeyringFromEnv();
const owner = createDatabase({ url, maxConnections: 1 });
try {
  const keyService = new KeyService({ keyring, loadUserKey: createUserKeyLoader(owner.db) });
  const rewrapped = await rewrapAllUserKeys(owner.db, keyService, keyring.currentVersion);
  const left = await countKeysNotOnKek(owner.db, keyring.currentVersion);
  console.log(
    `${String(rewrapped)} keys moved to version ${String(keyring.currentVersion)}, ${String(left)} left`,
  );
  if (left > 0) process.exitCode = 1;
} finally {
  await owner.close();
}
