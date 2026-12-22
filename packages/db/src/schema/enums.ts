import { pgEnum } from 'drizzle-orm/pg-core';

export const userStatus = pgEnum('user_status', ['active', 'disabled', 'deleting']);
export const oauthProvider = pgEnum('oauth_provider', ['google']);
export const devicePlatform = pgEnum('device_platform', ['web', 'android', 'ios']);
export const emailTokenPurpose = pgEnum('email_token_purpose', ['verify', 'reset']);

export const diaryTemplate = pgEnum('diary_template', [
  'personal',
  'startup',
  'gym',
  'learning',
  'travel',
  'career',
  'relationship',
  'project',
  'custom',
]);

export const entryType = pgEnum('entry_type', ['text', 'audio', 'video', 'image']);

/** Entry pipeline states (docs/SPEC.md Section 13.1). */
export const entryStatus = pgEnum('entry_status', [
  'DRAFT',
  'UPLOADING',
  'UPLOADED',
  'PROCESSING_MEDIA',
  'TRANSCRIBING',
  'ANALYZING',
  'EMBEDDING',
  'READY',
  'FAILED',
  'LOCKED',
]);

export const mediaKind = pgEnum('media_kind', [
  'original_inbox',
  'audio_normalized',
  'audio_stt',
  'video_720p',
  'thumbnail',
  'photo',
]);

export const uploadStatus = pgEnum('upload_status', [
  'initiated',
  'completed',
  'aborted',
  'expired',
]);
export const chunkSource = pgEnum('chunk_source', ['text', 'transcript', 'summary']);
export const summaryPeriod = pgEnum('summary_period', ['day', 'week', 'month']);
export const messageRole = pgEnum('message_role', ['user', 'assistant']);
export const aiPurpose = pgEnum('ai_purpose', [
  'transcribe',
  'analyze',
  'rollup',
  'ask',
  'embed',
  // Turning an Ask follow-up into a standalone question (small model).
  'rewrite',
]);
export const auditActor = pgEnum('audit_actor', ['user', 'system', 'worker']);
/** Account exports (PRIV-2): built by `export_account`, downloadable for 24 hours. */
export const exportStatus = pgEnum('export_status', ['pending', 'ready', 'failed', 'expired']);
export const syncOp = pgEnum('sync_op', ['upsert', 'delete']);
