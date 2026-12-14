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

/** What went wrong, in plain language, for a FAILED entry's `failureCode`. */
export function failureMessage(code: string | null): string {
  switch (code) {
    case 'UPLOAD_EXPIRED':
      return 'The upload didn’t finish in time. Record or upload it again.';
    case 'MEDIA_INVALID':
      return 'This file couldn’t be read as audio or video. Try another file.';
    case 'MEDIA_TOO_LONG':
      return 'This recording is longer than the limit for its type.';
    case 'MEDIA_PROCESSING_FAILED':
    case 'MEDIA_TOOL_UNAVAILABLE':
      return 'Preparing the recording failed.';
    case 'TRANSCRIPTION_FAILED':
      return 'Transcribing the recording failed.';
    case 'ANALYSIS_FAILED':
    case 'AI_OUTPUT_INVALID':
      return 'Analysing the entry failed.';
    case 'INDEXING_FAILED':
      return 'Adding the entry to search failed.';
    case 'PROCESSING_TIMEOUT':
      return 'Processing took too long and was stopped.';
    default:
      return 'Processing stopped because of an error.';
  }
}
