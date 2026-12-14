import type { DayPageResponse, EntryResponse } from '@lifebook/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { applyServerEvent } from './apply-server-event';

const diaryId = '00000000-0000-4000-8000-000000000001';
const entryId = '00000000-0000-4000-8000-000000000002';

const entry = (status: EntryResponse['status']): EntryResponse => ({
  id: entryId,
  diaryId,
  type: 'audio',
  status,
  failureCode: null,
  entryDate: '2026-12-14',
  recordedAt: '2026-12-14T08:00:00.000Z',
  tzOffsetMinutes: 330,
  title: null,
  content: null,
  note: null,
  lockedContent: null,
  wordCount: null,
  durationSeconds: 12,
  version: 1,
  createdAt: '2026-12-14T08:00:00.000Z',
  updatedAt: '2026-12-14T08:00:00.000Z',
});

function clientWithPage(status: EntryResponse['status']) {
  const client = new QueryClient();
  const key = ['pages', diaryId, 'day', '2026-12-14'];
  client.setQueryData<DayPageResponse>(key, {
    diaryId,
    date: '2026-12-14',
    entries: [entry(status)],
    summary: null,
  });
  return { client, key };
}

describe('applyServerEvent', () => {
  it('moves the entry on its cached day page to the new status', () => {
    const { client, key } = clientWithPage('TRANSCRIBING');
    applyServerEvent(client, {
      type: 'entry.status_changed',
      entryId,
      diaryId,
      status: 'FAILED',
      failureCode: 'TRANSCRIPTION_FAILED',
    });
    expect(client.getQueryData<DayPageResponse>(key)?.entries[0]).toMatchObject({
      status: 'FAILED',
      failureCode: 'TRANSCRIPTION_FAILED',
    });
  });

  it('refetches the entry details when its analysis may have changed', () => {
    const { client } = clientWithPage('ANALYZING');
    const insightKey = ['entry', entryId, 'insight'];
    client.setQueryData(insightKey, { stale: true });
    applyServerEvent(client, {
      type: 'entry.status_changed',
      entryId,
      diaryId,
      status: 'READY',
      failureCode: null,
    });
    expect(client.getQueryState(insightKey)?.isInvalidated).toBe(true);
  });

  it('refetches the pages of a diary when an unknown entry changes', () => {
    const { client, key } = clientWithPage('READY');
    applyServerEvent(client, {
      type: 'entry.status_changed',
      entryId: '00000000-0000-4000-8000-000000000009',
      diaryId,
      status: 'UPLOADED',
      failureCode: null,
    });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('refetches summaries when one is ready', () => {
    const client = new QueryClient();
    const key = ['summaries', diaryId, 'week', '2026-12-07'];
    client.setQueryData(key, []);
    applyServerEvent(client, {
      type: 'summary.ready',
      diaryId,
      period: 'week',
      periodStart: '2026-12-07',
    });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });
});
