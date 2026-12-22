import { z } from 'zod';
import { JobError, PermanentJobError } from '../../runtime/job-errors';
import type { Demuxer } from './container-sniffer';
import type { MediaProbe } from './media-validation';
import type { MediaTools } from '../../media/media-tools';
import { runTool } from '../../media/run-tool';

const PROBE_TIMEOUT_MS = 60_000;

const streamSchema = z.object({
  codec_type: z.string().optional(),
  codec_name: z.string().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  pix_fmt: z.string().optional(),
  side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
  disposition: z.object({ attached_pic: z.number().optional() }).optional(),
});

const probeOutputSchema = z.object({
  format: z.object({ duration: z.string().optional() }).optional(),
  streams: z.array(streamSchema).default([]),
});

/** Demuxers we read: the accepted containers, plus the image format of thumbnails. */
export type ProbeFormat = Demuxer | 'image2';

/**
 * Reads a media file's streams and duration with ffprobe, forcing `format` as the demuxer.
 * An unreadable file is MEDIA_INVALID; a probe that crashed or timed out is worth retrying.
 */
export async function probeMedia(
  tools: MediaTools,
  file: string,
  format: ProbeFormat,
): Promise<MediaProbe> {
  const result = await runTool(
    tools.ffprobe,
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'file',
      '-f',
      format,
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      file,
    ],
    { timeoutMs: PROBE_TIMEOUT_MS },
  );
  if (result.signal) throw new JobError('MEDIA_TOOL_FAILED', `ffprobe ended by ${result.signal}`);
  if (result.code !== 0) throw new PermanentJobError('MEDIA_INVALID', 'The file could not be read');

  let parsed: z.infer<typeof probeOutputSchema>;
  try {
    parsed = probeOutputSchema.parse(JSON.parse(result.stdout));
  } catch {
    throw new PermanentJobError('MEDIA_INVALID', 'The file could not be read');
  }

  const audio = parsed.streams.find((s) => s.codec_type === 'audio' && s.codec_name);
  const video = parsed.streams.find(
    (s) => s.codec_type === 'video' && s.codec_name && !s.disposition?.attached_pic,
  );
  const duration = Number.parseFloat(parsed.format?.duration ?? '');
  // Phones store upright video sideways plus a rotation; report the size as it is shown.
  const rotation = video?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0;
  const sideways = Math.abs(rotation) % 180 === 90;
  return {
    durationSeconds: Number.isFinite(duration) ? duration : null,
    audio: audio?.codec_name ? { codec: audio.codec_name } : null,
    video: video?.codec_name
      ? {
          codec: video.codec_name,
          width: (sideways ? video.height : video.width) ?? 0,
          height: (sideways ? video.width : video.height) ?? 0,
          ...(video.pix_fmt && { pixelFormat: video.pix_fmt }),
        }
      : null,
  };
}
