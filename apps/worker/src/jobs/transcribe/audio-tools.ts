import { stat } from 'node:fs/promises';
import { JobError } from '../../runtime/job-errors';
import type { MediaTools } from '../../media/media-tools';
import { runTool } from '../../media/run-tool';

const TOOL_TIMEOUT_MS = 5 * 60_000;
/** Peak level below which a recording counts as silent (room noise sits around -60 dB). */
export const SILENCE_MAX_VOLUME_DB = -50;

/** Our own speech copies are always Opus in WebM, written by process_media. */
const INPUT = ['-nostdin', '-hide_banner', '-protocol_whitelist', 'file', '-f', 'webm'];

/**
 * True when the loudest moment of the recording is below SILENCE_MAX_VOLUME_DB, so there is no
 * speech to send for recognition. Unclear output means "not silent": the recogniser decides.
 */
export async function isSilent(tools: MediaTools, file: string): Promise<boolean> {
  const result = await runTool(
    tools.ffmpeg,
    [...INPUT, '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-'],
    { timeoutMs: TOOL_TIMEOUT_MS, captureStderr: true },
  );
  if (result.code !== 0) throw new JobError('MEDIA_TOOL_FAILED', 'Could not measure the volume');
  const match = /max_volume:\s*(-?[\d.]+|-inf) dB/.exec(result.stderr);
  if (!match?.[1]) return false;
  return match[1] === '-inf' || Number(match[1]) < SILENCE_MAX_VOLUME_DB;
}

/** Copies `duration` seconds from `start` into a new WebM file, without re-encoding. */
export async function cutAudio(
  tools: MediaTools,
  file: string,
  { start, duration }: { start: number; duration: number },
  output: string,
): Promise<void> {
  const result = await runTool(
    tools.ffmpeg,
    [
      ...INPUT,
      '-loglevel',
      'error',
      '-y',
      '-ss',
      start.toFixed(3),
      '-t',
      duration.toFixed(3),
      '-i',
      file,
      '-map',
      '0:a:0',
      '-c',
      'copy',
      '-map_metadata',
      '-1',
      '-f',
      'webm',
      output,
    ],
    { timeoutMs: TOOL_TIMEOUT_MS },
  );
  const written = await stat(output).catch(() => null);
  if (result.code !== 0 || !written || written.size === 0) {
    throw new JobError('MEDIA_TOOL_FAILED', 'Could not cut the audio into chunks');
  }
}
