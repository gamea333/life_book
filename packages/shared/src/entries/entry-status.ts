import type { z } from 'zod';
import type { entryStatusSchema } from '../schemas/entries';

export type EntryStatus = z.infer<typeof entryStatusSchema>;

/** Media pipeline steps that do work in the background (docs/SPEC.md Section 13.1). */
export const PROCESSING_STATUSES = [
  'UPLOADED',
  'PROCESSING_MEDIA',
  'TRANSCRIBING',
  'ANALYZING',
  'EMBEDDING',
] as const satisfies readonly EntryStatus[];

export type ProcessingStatus = (typeof PROCESSING_STATUSES)[number];

/**
 * Allowed entry status transitions (docs/SPEC.md Section 13.1). Every step can fail; a failed
 * entry is retried from its last successful step, or uploaded again after an upload failure.
 * LOCKED entries hold client-side ciphertext only and never enter the pipeline.
 */
const TRANSITIONS: Record<EntryStatus, readonly EntryStatus[]> = {
  // A media entry whose upload was cancelled waits as a draft for a new upload.
  DRAFT: ['UPLOADING', 'READY'],
  UPLOADING: ['UPLOADED', 'DRAFT', 'FAILED'],
  UPLOADED: ['PROCESSING_MEDIA', 'FAILED'],
  // Diaries with AI disabled skip straight to READY once the media is playable.
  PROCESSING_MEDIA: ['TRANSCRIBING', 'READY', 'FAILED'],
  // Recordings with no speech (or no sound) skip analysis.
  TRANSCRIBING: ['ANALYZING', 'READY', 'FAILED'],
  ANALYZING: ['EMBEDDING', 'FAILED'],
  EMBEDDING: ['READY', 'FAILED'],
  // Re-analysis of a finished entry (ENT-7 "reanalyze").
  READY: ['ANALYZING'],
  FAILED: ['UPLOADING', ...PROCESSING_STATUSES],
  LOCKED: [],
};

export class IllegalTransitionError extends Error {
  constructor(
    readonly from: EntryStatus,
    readonly to: EntryStatus,
  ) {
    super(`Illegal entry status transition: ${from} → ${to}`);
    this.name = 'IllegalTransitionError';
  }
}

export function canTransition(from: EntryStatus, to: EntryStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Throws IllegalTransitionError unless `from → to` is allowed. */
export function assertTransition(from: EntryStatus, to: EntryStatus): void {
  if (!canTransition(from, to)) throw new IllegalTransitionError(from, to);
}

export function isProcessingStatus(status: EntryStatus): status is ProcessingStatus {
  return (PROCESSING_STATUSES as readonly EntryStatus[]).includes(status);
}
