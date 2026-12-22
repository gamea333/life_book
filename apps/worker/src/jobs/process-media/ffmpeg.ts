import { stat } from 'node:fs/promises';
import { JobError, PermanentJobError } from '../../runtime/job-errors';
import type { Demuxer } from './container-sniffer';
import type { MediaTools } from '../../media/media-tools';
import { runTool } from '../../media/run-tool';

/** A 10-minute video encodes in well under this on a small VM; it only stops runaway jobs. */
const TRANSCODE_TIMEOUT_MS = 30 * 60_000;

/** Splits a literal list of flags; values that can contain spaces (paths) are passed separately. */
const flags = (text: string): string[] => text.split(/\s+/).filter(Boolean);

const GLOBAL = flags('-nostdin -hide_banner -loglevel error -y');

/**
 * Output options that drop whatever the source carried (GPS position, device, titles): only
 * picture and sound reach the stored files.
 */
const STRIP_METADATA = flags('-map_metadata -1 -map_chapters -1');

export interface TranscodeInput {
  file: string;
  demuxer: Demuxer;
  /** Seconds of input to read; stops files that are far over the length limit. */
  windowSeconds: number;
}

/** Input options come first; `-f` pins the demuxer and `-protocol_whitelist` keeps it on local files. */
const inputArgs = ({ file, demuxer, windowSeconds }: TranscodeInput) => [
  ...flags('-protocol_whitelist file -f'),
  demuxer,
  '-t',
  String(windowSeconds),
  '-i',
  file,
];

/** The picture fits within 1280 × 720 (720 × 1280 upright), with even sides as H.264 needs. */
const SCALE_720P = "scale=w='trunc(if(gt(iw,ih),min(1280,iw),min(720,iw))/2)*2':h=-2";

async function run(tools: MediaTools, args: string[], output: string): Promise<void> {
  const result = await runTool(tools.ffmpeg, args, { timeoutMs: TRANSCODE_TIMEOUT_MS });
  if (result.signal) throw new JobError('MEDIA_TOOL_FAILED', `ffmpeg ended by ${result.signal}`);
  // A clean failure means the tool understood the request but not the file.
  if (result.code !== 0) {
    throw new PermanentJobError('MEDIA_INVALID', 'The file could not be decoded');
  }
  const written = await stat(output).catch(() => null);
  if (!written || written.size === 0) {
    throw new PermanentJobError('MEDIA_INVALID', 'The file has nothing to play');
  }
}

/** Speech-ready audio: Opus, 32 kbps, mono, 16 kHz, in WebM (docs/SPEC.md Section 13.4). */
export async function transcodeAudio(
  tools: MediaTools,
  input: TranscodeInput,
  output: string,
): Promise<void> {
  const args = [
    ...GLOBAL,
    ...inputArgs(input),
    ...STRIP_METADATA,
    ...flags('-map 0:a:0 -vn -sn -dn -c:a libopus -b:a 32k -ar 16000 -ac 1 -f webm'),
    output,
  ];
  await run(tools, args, output);
}

/** Video: H.264 up to 720p (CRF 28, veryfast) with AAC 64 kbps, ready to stream from the start. */
export async function transcodeVideo(
  tools: MediaTools,
  input: TranscodeInput,
  output: string,
): Promise<void> {
  const args = [
    ...GLOBAL,
    ...inputArgs(input),
    ...STRIP_METADATA,
    ...flags('-map 0:v:0 -map 0:a:0? -sn -dn'),
    ...['-vf', SCALE_720P],
    ...flags('-c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p'),
    ...flags('-c:a aac -b:a 64k -movflags +faststart -f mp4'),
    output,
  ];
  await run(tools, args, output);
}

/** H.264 every browser plays, no larger than 1080p, can be stored as it is. */
export function canKeepVideo(video: {
  codec: string;
  width: number;
  height: number;
  pixelFormat?: string;
}) {
  return (
    video.codec === 'h264' &&
    video.pixelFormat === 'yuv420p' &&
    Math.max(video.width, video.height) <= 1920
  );
}

/**
 * The `light` profile for a server with a fraction of a CPU: moves suitable H.264 into a new file
 * untouched, and encodes anything else as a small picture with the fastest settings on one thread.
 */
export async function convertVideoLightly(
  tools: MediaTools,
  input: TranscodeInput,
  keepVideo: boolean,
  output: string,
): Promise<void> {
  const picture = keepVideo
    ? flags('-c:v copy')
    : [
        '-vf',
        "fps=15,scale=w='trunc(if(gt(iw,ih),min(640,iw),min(360,iw))/2)*2':h=-2",
        ...flags('-c:v libx264 -preset ultrafast -crf 30 -pix_fmt yuv420p -threads 1'),
      ];
  const args = [
    ...GLOBAL,
    ...flags('-threads 1'),
    ...inputArgs(input),
    ...STRIP_METADATA,
    ...flags('-map 0:v:0 -map 0:a:0? -sn -dn'),
    ...picture,
    ...flags('-c:a aac -b:a 64k -movflags +faststart -f mp4'),
    output,
  ];
  await run(tools, args, output);
}

/** A still from the processed video, at most 640 pixels wide. */
export async function extractThumbnail(
  tools: MediaTools,
  videoFile: string,
  atSeconds: number,
  output: string,
): Promise<void> {
  const args = [
    ...GLOBAL,
    ...flags('-protocol_whitelist file -ss'),
    atSeconds.toFixed(2),
    ...flags('-f mov -i'),
    videoFile,
    ...STRIP_METADATA,
    ...flags('-frames:v 1'),
    ...['-vf', "scale=w='min(640,iw)':h=-2"],
    ...flags('-pix_fmt yuvj420p -q:v 5 -f image2 -update 1'),
    output,
  ];
  await run(tools, args, output);
}

/**
 * A photo drawn again as a new JPEG of at most 2048 pixels a side, so nothing else that was in the
 * uploaded file (location, device, trailing data) is kept.
 */
export async function convertPhoto(
  tools: MediaTools,
  photoFile: string,
  output: string,
): Promise<void> {
  const args = [
    ...GLOBAL,
    ...flags('-threads 1 -protocol_whitelist file -f jpeg_pipe -i'),
    photoFile,
    ...STRIP_METADATA,
    ...flags('-map 0:v:0 -frames:v 1'),
    ...['-vf', "scale=w='min(2048,iw)':h='min(2048,ih)':force_original_aspect_ratio=decrease"],
    ...flags('-pix_fmt yuvj420p -q:v 4 -f image2 -update 1'),
    output,
  ];
  await run(tools, args, output);
}
