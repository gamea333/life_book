import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { jobsForEvent, liveEventFor } from './event-routing';

const entryId = randomUUID();
const userId = randomUUID();

describe('event routing', () => {
  it('starts media processing when an upload completes, with an id per upload', () => {
    const uploadId = randomUUID();
    const jobs = jobsForEvent({ type: 'media.uploaded', entryId, userId, uploadId });
    expect(jobs).toEqual([
      {
        name: 'process_media',
        id: `process_media.${entryId}.${uploadId}`,
        data: { entryId, userId },
      },
    ]);
    // The same event always maps to the same job id, so relaying it twice enqueues once.
    expect(jobsForEvent({ type: 'media.uploaded', entryId, userId, uploadId })).toEqual(jobs);
  });

  it('starts transcription once per processed audio', () => {
    const assetId = randomUUID();
    expect(jobsForEvent({ type: 'media.processed', entryId, userId, assetId })).toEqual([
      { name: 'transcribe', id: `transcribe.${entryId}.${assetId}`, data: { entryId, userId } },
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
    expect(jobsForEvent(event)).toEqual([]);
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

  it('sends nothing live for events clients do not need', () => {
    expect(liveEventFor({ type: 'entry.text_changed', entryId, userId })).toBeNull();
    expect(liveEventFor({ type: 'media.uploaded', entryId, userId, uploadId: entryId })).toBeNull();
  });
});
