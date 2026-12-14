import type { EntryResponse } from '@lifebook/shared';

type EntryStatus = EntryResponse['status'];

/** Plain-language pipeline status for a voice or video entry (docs/SPEC.md Section 13). */
export const ENTRY_STATUS_LABELS: Record<EntryStatus, string> = {
  DRAFT: 'Not uploaded',
  UPLOADING: 'Uploading',
  UPLOADED: 'Queued',
  PROCESSING_MEDIA: 'Preparing media',
  TRANSCRIBING: 'Transcribing',
  ANALYZING: 'Analyzing',
  EMBEDDING: 'Indexing',
  READY: 'Ready',
  FAILED: 'Failed',
  LOCKED: 'Locked',
};

/** Statuses the pipeline is still working through. */
export const isProcessing = (status: EntryStatus) =>
  status === 'UPLOADED' ||
  status === 'PROCESSING_MEDIA' ||
  status === 'TRANSCRIBING' ||
  status === 'ANALYZING' ||
  status === 'EMBEDDING';
