import { describe, expect, it } from 'vitest';
import { entryStatusSchema } from '../schemas/entries';
import {
  assertTransition,
  canTransition,
  IllegalTransitionError,
  isProcessingStatus,
  type EntryStatus,
} from './entry-status';

const pipeline: EntryStatus[] = [
  'UPLOADING',
  'UPLOADED',
  'PROCESSING_MEDIA',
  'TRANSCRIBING',
  'ANALYZING',
  'EMBEDDING',
  'READY',
];

describe('entry status transitions', () => {
  it('allows the media pipeline in order', () => {
    for (let i = 1; i < pipeline.length; i++) {
      expect(() => {
        assertTransition(pipeline[i - 1] as EntryStatus, pipeline[i] as EntryStatus);
      }).not.toThrow();
    }
  });

  it('lets every step before READY fail', () => {
    for (const status of pipeline.slice(0, -1)) expect(canTransition(status, 'FAILED')).toBe(true);
  });

  it('retries a failed entry from any step, or uploads again', () => {
    for (const status of ['UPLOADING', 'UPLOADED', 'TRANSCRIBING', 'EMBEDDING'] as const) {
      expect(canTransition('FAILED', status)).toBe(true);
    }
  });

  it.each<[EntryStatus, EntryStatus]>([
    ['UPLOADING', 'READY'],
    ['UPLOADED', 'TRANSCRIBING'],
    ['TRANSCRIBING', 'PROCESSING_MEDIA'],
    ['READY', 'UPLOADING'],
    ['READY', 'FAILED'],
    ['FAILED', 'READY'],
    ['DRAFT', 'PROCESSING_MEDIA'],
    ['LOCKED', 'READY'],
    ['READY', 'LOCKED'],
    ['TRANSCRIBING', 'TRANSCRIBING'],
  ])('rejects %s → %s', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => {
      assertTransition(from, to);
    }).toThrow(IllegalTransitionError);
  });

  it('never leaves LOCKED', () => {
    for (const to of entryStatusSchema.options) expect(canTransition('LOCKED', to)).toBe(false);
  });

  it('names both states in the error', () => {
    expect(() => {
      assertTransition('READY', 'UPLOADING');
    }).toThrow('READY → UPLOADING');
  });

  it('knows which statuses are background steps', () => {
    expect(isProcessingStatus('TRANSCRIBING')).toBe(true);
    expect(isProcessingStatus('READY')).toBe(false);
    expect(isProcessingStatus('UPLOADING')).toBe(false);
  });
});
