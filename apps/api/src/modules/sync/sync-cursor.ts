import { SYNC_RETENTION_DAYS } from '@lifebook/db';
import { AppError } from '@lifebook/shared';
import { z } from 'zod';

const feedPosition = {
  /** Every change up to this `sync_changes` id has been sent, or will be by the snapshot. */
  change: z.number().int().nonnegative(),
  /** When this position was current, in milliseconds. */
  at: z.number().int().nonnegative(),
};

export const SNAPSHOT_STAGES = ['diary', 'entry', 'summary'] as const;
export type SnapshotStage = (typeof SNAPSHOT_STAGES)[number];

const cursorSchema = z.discriminatedUnion('mode', [
  /** First sync: sending everything, ordered by kind and id. Changes made meanwhile follow it. */
  z.object({
    mode: z.literal('snapshot'),
    ...feedPosition,
    stage: z.enum(SNAPSHOT_STAGES),
    after: z.uuid().nullable(),
  }),
  z.object({ mode: z.literal('changes'), ...feedPosition }),
]);
export type SyncCursor = z.infer<typeof cursorSchema>;

export const encodeCursor = (cursor: SyncCursor): string =>
  Buffer.from(JSON.stringify(cursor)).toString('base64url');

/**
 * Not signed: a made-up cursor only changes which of the user's own rows they are sent. Throws
 * SYNC_RESET_REQUIRED once changes after it may have been removed.
 */
export function decodeCursor(raw: string, now: Date): SyncCursor {
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    json = undefined;
  }
  const parsed = cursorSchema.safeParse(json);
  if (!parsed.success) throw new AppError('VALIDATION_FAILED', 'Unknown sync cursor');
  if (now.getTime() - parsed.data.at > SYNC_RETENTION_DAYS * 86_400_000) {
    throw new AppError('SYNC_RESET_REQUIRED', 'Start again without a cursor');
  }
  return parsed.data;
}
