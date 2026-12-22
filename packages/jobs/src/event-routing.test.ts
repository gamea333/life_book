import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  INDEX_DEBOUNCE_MS,
  jobsForEvent,
  liveEventFor,
  TEXT_ANALYSIS_DEBOUNCE_MS,
} from './event-routing';

const entryId = randomUUID();
const userId = randomUUID();

describe('event routing', () => {
  it('starts media processing when an upload completes, with an id per upload', () => {
    const uploadId = randomUUID();
    const jobs = jobsForEvent({ type: 'media.uploaded', entryId, userId, uploadId }, 7);
    expect(jobs).toEqual([
      {
        name: 'process_media',
        id: `process_media.${entryId}.${uploadId}`,
        data: { entryId, userId },
      },
    ]);
    // The same event always maps to the same job id, so relaying it twice enqueues once.
    expect(jobsForEvent({ type: 'media.uploaded', entryId, userId, uploadId }, 7)).toEqual(jobs);
  });

  it('starts transcription once per processed audio', () => {
    const assetId = randomUUID();
    expect(jobsForEvent({ type: 'media.processed', entryId, userId, assetId }, 8)).toEqual([
      { name: 'transcribe', id: `transcribe.${entryId}.${assetId}`, data: { entryId, userId } },
    ]);
  });

  it('analyses a new transcript at once', () => {
    expect(jobsForEvent({ type: 'entry.transcribed', entryId, userId }, 11)).toEqual([
      {
        name: 'analyze_entry',
        id: `analyze_entry.${entryId}.transcript.11`,
        data: { entryId, userId },
      },
    ]);
  });

  it('debounces analysis of text edits per entry', () => {
    const [first] = jobsForEvent({ type: 'entry.text_changed', entryId, userId }, 12);
    const [second] = jobsForEvent({ type: 'entry.text_changed', entryId, userId }, 13);
    expect(first).toMatchObject({
      name: 'analyze_entry',
      id: `analyze_entry.${entryId}.edit.12`,
      debounce: { key: `analyze_entry.${entryId}.debounce`, delayMs: TEXT_ANALYSIS_DEBOUNCE_MS },
    });
    // Each save is its own job id, but they share one debounce key.
    expect(second?.id).not.toBe(first?.id);
    expect(second?.debounce?.key).toBe(first?.debounce?.key);
  });

  it('waits a shorter time for text analysis when told to', () => {
    const [job] = jobsForEvent({ type: 'entry.text_changed', entryId, userId }, 12, {
      textAnalysisDebounceMs: 15_000,
    });
    expect(job?.debounce?.delayMs).toBe(15_000);
  });

  it('indexes an entry once its analysis stage ends, folding close announcements', () => {
    const [job] = jobsForEvent({ type: 'entry.analyzed', entryId, userId }, 14);
    expect(job).toEqual({
      name: 'embed_entry',
      id: `embed_entry.${entryId}.14`,
      data: { entryId, userId },
      debounce: { key: `embed_entry.${entryId}.debounce`, delayMs: INDEX_DEBOUNCE_MS },
    });
  });

  it('resumes a failed entry at the requested step, with a job id per request', () => {
    expect(
      jobsForEvent({ type: 'entry.retry_requested', entryId, userId, step: 'transcribe' }, 21),
    ).toEqual([
      { name: 'transcribe', id: `transcribe.${entryId}.retry.21`, data: { entryId, userId } },
    ]);
  });

  it('re-analyses an entry on request, apart from any earlier analysis job', () => {
    expect(jobsForEvent({ type: 'entry.reanalyze_requested', entryId, userId }, 22)).toEqual([
      {
        name: 'analyze_entry',
        id: `analyze_entry.${entryId}.reanalyze.22`,
        data: { entryId, userId },
      },
    ]);
  });

  it('turns status changes into live events without jobs', () => {
    const event = {
      type: 'entry.status_changed',
      entryId,
      userId,
      diaryId: randomUUID(),
      status: 'FAILED',
      failureCode: 'MEDIA_INVALID',
    } as const;
    expect(jobsForEvent(event, 9)).toEqual([]);
    expect(liveEventFor(event)).toEqual({
      userId,
      event: {
        type: 'entry.status_changed',
        entryId,
        diaryId: event.diaryId,
        status: 'FAILED',
        failureCode: 'MEDIA_INVALID',
      },
    });
  });

  it('builds an export once per request and tells the user when it is ready', () => {
    const exportId = randomUUID();
    const requested = { type: 'account.export_requested', userId, exportId } as const;
    expect(jobsForEvent(requested, 20)).toEqual([
      { name: 'export_account', id: `export_account.${exportId}`, data: { userId, exportId } },
    ]);
    expect(liveEventFor(requested)).toBeNull();
    const ready = { type: 'account.export_ready', userId, exportId } as const;
    expect(jobsForEvent(ready, 21)).toEqual([]);
    expect(liveEventFor(ready)).toEqual({ userId, event: { type: 'export.ready', exportId } });
  });

  it('purges a deleted account with one job per user', () => {
    const event = { type: 'account.deletion_requested', userId } as const;
    expect(jobsForEvent(event, 22)).toEqual([
      { name: 'delete_account', id: `delete_account.${userId}`, data: { userId } },
    ]);
    expect(liveEventFor(event)).toBeNull();
  });

  it('sends nothing live for events clients do not need', () => {
    expect(liveEventFor({ type: 'entry.text_changed', entryId, userId })).toBeNull();
    expect(liveEventFor({ type: 'media.uploaded', entryId, userId, uploadId: entryId })).toBeNull();
  });
});
