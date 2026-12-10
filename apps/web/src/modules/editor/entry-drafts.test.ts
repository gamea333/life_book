import type { TiptapDoc } from '@lifebook/shared';
import { describe, expect, it } from 'vitest';
import { resolveDraft, type EntryDraft } from './entry-drafts';

const doc = (text: string): TiptapDoc => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const draft = (text: string, baseVersion: number | undefined): EntryDraft => ({
  entryId: 'e1',
  diaryId: 'd1',
  entryDate: '2026-12-11',
  content: doc(text),
  baseVersion,
  recordedAt: '2026-12-11T08:00:00.000Z',
  tzOffsetMinutes: 330,
  updatedAt: '2026-12-11T08:01:00.000Z',
});

describe('resolveDraft', () => {
  it('ignores a missing draft', () => {
    expect(resolveDraft(undefined, { version: 1, content: doc('a') })).toBe('none');
  });

  it('restores a draft of an entry the server does not have yet', () => {
    expect(resolveDraft(draft('hello', undefined), null)).toBe('restore');
  });

  it('restores a draft that builds on the current server version', () => {
    expect(resolveDraft(draft('hello world', 2), { version: 2, content: doc('hello') })).toBe(
      'restore',
    );
  });

  it('discards a draft the server already has', () => {
    expect(resolveDraft(draft('hello', 1), { version: 3, content: doc('hello') })).toBe('discard');
  });

  it('flags a draft based on an older version as a conflict', () => {
    expect(resolveDraft(draft('mine', 1), { version: 2, content: doc('theirs') })).toBe('conflict');
  });
});
