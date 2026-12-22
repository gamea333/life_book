'use client';

import { isApiError } from '@lifebook/api-client';
import type { EntryResponse, TiptapDoc } from '@lifebook/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { APP_TZ_OFFSET_MINUTES } from '../pages/local-dates';
import { deleteDraft, writeDraft, type EntryDraft } from './entry-drafts';

/** Quiet time after the last keystroke before saving (ENT-1). */
const SAVE_DELAY_MS = 1200;
const DRAFT_DELAY_MS = 250;
const RETRY_DELAY_MS = 10_000;

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'offline' | 'error' | 'conflict';

export interface EntryTarget {
  entryId: string;
  diaryId: string;
  entryDate: string;
}

interface Capture {
  recordedAt: string;
  tzOffsetMinutes: number;
}

/** Where an entry is saved. Locked diaries seal it on this device first and keep no drafts. */
export interface EntryStore {
  save: (
    entryId: string,
    input: EntryTarget & Capture & { content: TiptapDoc; version?: number },
  ) => Promise<EntryResponse>;
  load: (entryId: string) => Promise<EntryResponse>;
  /** Whether unsaved text may be kept in this browser's storage. */
  drafts: boolean;
}

/** Text entries saved by the server, which encrypts them itself. */
export const serverEntryStore: EntryStore = {
  save: (entryId, { diaryId, entryDate, recordedAt, tzOffsetMinutes, content, version }) =>
    api.entries.put(entryId, {
      diaryId,
      type: 'text',
      entryDate,
      recordedAt,
      tzOffsetMinutes,
      content,
      ...(version === undefined ? {} : { version }),
    }),
  load: (entryId) => api.entries.get(entryId),
  drafts: true,
};

interface AutosaveOptions extends EntryTarget {
  store?: EntryStore;
  /** The version the editor was loaded from; undefined for an entry not yet saved. */
  initialVersion: number | undefined;
  /** Capture time of a draft or saved entry; a new entry takes the time of its first keystroke. */
  initialCapture?: Capture | undefined;
  onSaved: (entry: EntryResponse) => void;
}

const captureNow = (): Capture => ({
  recordedAt: new Date().toISOString(),
  tzOffsetMinutes: APP_TZ_OFFSET_MINUTES,
});

/**
 * Debounced, version-aware autosave for one text entry (docs/SPEC.md Section 9.2).
 *
 * Every change is first written to a local draft, then sent with the version it is based on.
 * A 409 stops saving until the user picks a side; network failures keep the draft and retry
 * when the browser comes back online.
 */
export function useEntryAutosave({
  entryId,
  diaryId,
  entryDate,
  initialVersion,
  initialCapture,
  onSaved,
  store = serverEntryStore,
}: AutosaveOptions) {
  const [status, setStatus] = useState<SaveStatus>('idle');
  const [conflict, setConflict] = useState(false);

  const version = useRef(initialVersion);
  const capture = useRef(initialCapture);
  const unsaved = useRef<TiptapDoc | null>(null);
  const inFlight = useRef(false);
  const blocked = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const draftTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onSavedRef = useRef(onSaved);
  const saveRef = useRef<() => Promise<void>>(() => Promise.resolve());
  useEffect(() => {
    onSavedRef.current = onSaved;
  });
  const saveLater = useCallback((delay: number) => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void saveRef.current(), delay);
  }, []);

  const draftFor = useCallback(
    (content: TiptapDoc): EntryDraft => {
      capture.current ??= captureNow();
      return {
        entryId,
        diaryId,
        entryDate,
        content,
        baseVersion: version.current,
        ...capture.current,
        updatedAt: new Date().toISOString(),
      };
    },
    [entryId, diaryId, entryDate],
  );

  const persistDraft = useCallback(() => {
    clearTimeout(draftTimer.current);
    if (unsaved.current && store.drafts) void writeDraft(draftFor(unsaved.current));
  }, [draftFor, store.drafts]);

  const save = useCallback(async (): Promise<void> => {
    clearTimeout(saveTimer.current);
    const content = unsaved.current;
    if (!content || inFlight.current || blocked.current) return;
    capture.current ??= captureNow();
    inFlight.current = true;
    setStatus('saving');
    try {
      const saved = await store.save(entryId, {
        entryId,
        diaryId,
        entryDate,
        ...capture.current,
        content,
        ...(version.current === undefined ? {} : { version: version.current }),
      });
      version.current = saved.version;
      onSavedRef.current(saved);
      if (unsaved.current === content) {
        unsaved.current = null;
        clearTimeout(draftTimer.current);
        if (store.drafts) await deleteDraft(entryId);
        setStatus('saved');
      } else {
        // Typed while saving: rebase the draft on the new version and save again.
        persistDraft();
        saveLater(SAVE_DELAY_MS);
      }
    } catch (error) {
      if (isApiError(error, 'VERSION_CONFLICT')) {
        blocked.current = true;
        persistDraft();
        setConflict(true);
        setStatus('conflict');
      } else if (isApiError(error)) {
        // Rejected by the server (e.g. too long): retrying the same text will not help.
        setStatus('error');
      } else {
        setStatus('offline');
        saveLater(RETRY_DELAY_MS);
      }
    } finally {
      inFlight.current = false;
    }
  }, [entryId, diaryId, entryDate, persistDraft, saveLater, store]);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  /** Record an edit: keep it locally at once, send it after a pause. */
  const change = useCallback(
    (content: TiptapDoc) => {
      unsaved.current = content;
      clearTimeout(draftTimer.current);
      draftTimer.current = setTimeout(persistDraft, DRAFT_DELAY_MS);
      if (blocked.current) return;
      setStatus('pending');
      saveLater(SAVE_DELAY_MS);
    },
    [persistDraft, saveLater],
  );

  /** Enter the conflict state for a restored draft that builds on an older version. */
  const markConflict = useCallback((content: TiptapDoc) => {
    unsaved.current = content;
    blocked.current = true;
    setConflict(true);
    setStatus('conflict');
  }, []);

  /** Overwrite the server copy with this editor's text. */
  const keepMine = useCallback(async () => {
    const latest = await store.load(entryId);
    version.current = latest.version;
    blocked.current = false;
    setConflict(false);
    await save();
  }, [entryId, save, store]);

  /** Drop this editor's changes and return the server copy to show instead. */
  const takeLatest = useCallback(async () => {
    const latest = await store.load(entryId);
    version.current = latest.version;
    unsaved.current = null;
    blocked.current = false;
    clearTimeout(draftTimer.current);
    clearTimeout(saveTimer.current);
    if (store.drafts) await deleteDraft(entryId);
    setConflict(false);
    setStatus('saved');
    onSavedRef.current(latest);
    return latest;
  }, [entryId, store]);

  useEffect(() => {
    const retry = () => void save();
    window.addEventListener('online', retry);
    return () => {
      window.removeEventListener('online', retry);
      // Leaving the page: keep the draft and send what is pending right away.
      persistDraft();
      void save();
    };
  }, [save, persistDraft]);

  return { status, conflict, change, markConflict, keepMine, takeLatest };
}
