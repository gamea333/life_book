'use client';

import { useSyncExternalStore } from 'react';

/**
 * Keys of unlocked diaries, in memory only: never stored, gone on reload, sign-out or "Lock now".
 */
const keys = new Map<string, Uint8Array>();
const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

export const lockedKeys = {
  get: (diaryId: string) => keys.get(diaryId),
  set(diaryId: string, key: Uint8Array) {
    keys.set(diaryId, key);
    notify();
  },
  /** Forgets one diary's key, or every key. */
  forget(diaryId?: string) {
    const drop = diaryId === undefined ? [...keys.keys()] : [diaryId];
    for (const id of drop) {
      keys.get(id)?.fill(0);
      keys.delete(id);
    }
    notify();
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** The key of an unlocked diary, or undefined while it is locked. */
export function useDiaryKey(diaryId: string): Uint8Array | undefined {
  return useSyncExternalStore(
    lockedKeys.subscribe,
    () => lockedKeys.get(diaryId),
    () => undefined,
  );
}
