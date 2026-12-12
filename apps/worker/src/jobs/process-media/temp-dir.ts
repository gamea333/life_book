import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';

/** Runs `fn` in a fresh directory under `root` and removes it afterwards, even on failure. */
export async function withTempDir<T>(root: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(root, 'lifebook-media-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
