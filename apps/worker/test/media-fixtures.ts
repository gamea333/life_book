import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function ffmpeg(args: string[]): void {
  const result = spawnSync(
    'ffmpeg',
    ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...args],
    {
      encoding: 'utf8',
    },
  );
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr}`);
}

const sine = (seconds: number) => [
  '-f',
  'lavfi',
  '-i',
  `sine=frequency=440:duration=${String(seconds)}`,
];
const picture = (size: string, seconds: number) => [
  '-f',
  'lavfi',
  '-i',
  `testsrc=size=${size}:rate=25:duration=${String(seconds)}`,
];

export interface Fixture {
  file: string;
  mime: string;
  type: 'audio' | 'video' | 'image';
  /** Length in seconds. */
  seconds: number;
}

/** Real media files made with ffmpeg: every accepted container, plus a portrait and an HD video. */
export function makeGoodFixtures(dir: string): Record<string, Fixture> {
  const at = (name: string) => join(dir, name);
  const video = (name: string, size: string, format: string, extra: string[] = []) => {
    ffmpeg([
      ...picture(size, 2),
      ...sine(2),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      ...extra,
      '-f',
      format,
      at(name),
    ]);
  };

  ffmpeg([...sine(3), '-c:a', 'libopus', '-f', 'webm', at('voice.webm')]);
  ffmpeg([...sine(3), '-c:a', 'libopus', '-f', 'ogg', at('voice.ogg')]);
  ffmpeg([...sine(3), '-c:a', 'aac', '-f', 'ipod', at('voice.m4a')]);
  ffmpeg([...sine(3), '-c:a', 'libmp3lame', '-f', 'mp3', at('voice.mp3')]);
  ffmpeg([...sine(3), '-c:a', 'pcm_s16le', '-f', 'wav', at('voice.wav')]);
  video('clip.mp4', '640x360', 'mp4');
  video('clip.mov', '640x360', 'mov');
  video('portrait.mp4', '360x640', 'mp4');
  video('hd.mp4', '1920x1080', 'mp4');
  ffmpeg([
    ...picture('3000x1500', 1),
    ...['-frames:v', '1', '-metadata', 'comment=GPS 12.97 77.59', '-f', 'image2', at('photo.jpg')],
  ]);
  ffmpeg([
    ...picture('320x180', 2),
    ...sine(2),
    '-c:v',
    'libvpx',
    '-c:a',
    'libopus',
    '-shortest',
    '-f',
    'webm',
    at('clip.webm'),
  ]);

  return {
    'webm/opus': { file: at('voice.webm'), mime: 'audio/webm', type: 'audio', seconds: 3 },
    'ogg/opus': { file: at('voice.ogg'), mime: 'audio/ogg', type: 'audio', seconds: 3 },
    m4a: { file: at('voice.m4a'), mime: 'audio/mp4', type: 'audio', seconds: 3 },
    mp3: { file: at('voice.mp3'), mime: 'audio/mpeg', type: 'audio', seconds: 3 },
    wav: { file: at('voice.wav'), mime: 'audio/wav', type: 'audio', seconds: 3 },
    mp4: { file: at('clip.mp4'), mime: 'video/mp4', type: 'video', seconds: 2 },
    mov: { file: at('clip.mov'), mime: 'video/quicktime', type: 'video', seconds: 2 },
    'webm/vp8': { file: at('clip.webm'), mime: 'video/webm', type: 'video', seconds: 2 },
    portrait: { file: at('portrait.mp4'), mime: 'video/mp4', type: 'video', seconds: 2 },
    hd: { file: at('hd.mp4'), mime: 'video/mp4', type: 'video', seconds: 2 },
    photo: { file: at('photo.jpg'), mime: 'image/jpeg', type: 'image', seconds: 0 },
  };
}

/** Files that look like media but are not: each must end in MEDIA_INVALID. */
export async function makeBadFixtures(
  dir: string,
  goodMp4: string,
): Promise<Record<string, Fixture>> {
  const at = (name: string) => join(dir, name);
  const bad = (file: string, mime: string, type: Fixture['type'] = 'audio'): Fixture => ({
    file,
    mime,
    type,
    seconds: 0,
  });

  // A WebM header followed by noise.
  await writeFile(
    at('noise.webm'),
    Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), randomBytes(5000)]),
  );
  // A Windows program renamed to .mp4.
  await writeFile(at('program.mp4'), Buffer.concat([Buffer.from('MZ'), randomBytes(5000)]));
  await writeFile(at('notes.mp3'), 'These are my notes, not music. '.repeat(50));
  // An HLS playlist pointing at files on disk: must never reach ffmpeg.
  await writeFile(
    at('playlist.m4a'),
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:5,\nfile:///etc/hosts\n#EXT-X-ENDLIST\n',
  );
  // A real MP4 cut off before its index.
  await writeFile(at('cut.mp4'), (await readFile(goodMp4)).subarray(0, 1500));
  ffmpeg([...picture('5000x100', 1), '-frames:v', '1', '-f', 'image2', at('huge.jpg')]);
  return {
    noise: bad(at('noise.webm'), 'audio/webm'),
    program: bad(at('program.mp4'), 'video/mp4', 'video'),
    notes: bad(at('notes.mp3'), 'audio/mpeg'),
    playlist: bad(at('playlist.m4a'), 'audio/mp4'),
    cut: bad(at('cut.mp4'), 'video/mp4', 'video'),
    'video as photo': bad(goodMp4, 'image/jpeg', 'image'),
    'huge photo': bad(at('huge.jpg'), 'image/jpeg', 'image'),
  };
}

/** A 31-minute recording (8 kHz, 8-bit: about 15 MB) to exceed the 30-minute audio limit. */
export function makeTooLongAudio(dir: string): Fixture {
  const file = join(dir, 'long.wav');
  ffmpeg([...sine(31 * 60), '-ar', '8000', '-c:a', 'pcm_u8', '-f', 'wav', file]);
  return { file, mime: 'audio/wav', type: 'audio', seconds: 31 * 60 };
}
