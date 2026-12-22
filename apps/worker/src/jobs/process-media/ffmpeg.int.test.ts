import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { makeGoodFixtures } from '../../../test/media-fixtures';
import { DEFAULT_TOOLS } from '../../media/media-tools';
import { canKeepVideo, convertVideoLightly } from './ffmpeg';
import { probeMedia } from './ffprobe';

const dir = await mkdtemp(join(tmpdir(), 'lifebook-light-'));
const good = makeGoodFixtures(dir);
afterAll(() => rm(dir, { recursive: true, force: true }));

async function convert(name: string, demuxer: 'mov' | 'matroska') {
  const file = good[name]?.file ?? '';
  const source = await probeMedia(DEFAULT_TOOLS, file, demuxer);
  const keep = source.video !== null && canKeepVideo(source.video);
  const output = join(dir, `${name.replace('/', '-')}.light.mp4`);
  await convertVideoLightly(DEFAULT_TOOLS, { file, demuxer, windowSeconds: 60 }, keep, output);
  return { keep, source, result: await probeMedia(DEFAULT_TOOLS, output, 'mov') };
}

describe('light video conversion', () => {
  it('keeps browser-ready H.264 at its own size', async () => {
    const { keep, source, result } = await convert('hd', 'mov');
    expect(keep).toBe(true);
    expect(result.video).toEqual(source.video);
    expect(result.audio?.codec ?? 'aac').toBe('aac');
  });

  it('encodes other codecs as H.264 with sound', async () => {
    const { keep, result } = await convert('webm/vp8', 'matroska');
    expect(keep).toBe(false);
    expect(result.video).toMatchObject({ codec: 'h264', width: 320, height: 180 });
    expect(result.audio?.codec).toBe('aac');
  });

  it('does not keep pictures browsers may not play', () => {
    const base = { codec: 'h264', width: 1280, height: 720, pixelFormat: 'yuv420p' };
    expect(canKeepVideo({ ...base, codec: 'hevc' })).toBe(false);
    expect(canKeepVideo({ ...base, pixelFormat: 'yuv420p10le' })).toBe(false);
    expect(canKeepVideo({ ...base, width: 3840, height: 2160 })).toBe(false);
  });
});
