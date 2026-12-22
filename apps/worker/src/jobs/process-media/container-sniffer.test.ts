import { describe, expect, it } from 'vitest';
import { sniffContainer } from './container-sniffer';

const head = (...bytes: number[]) => Buffer.from([...bytes, ...new Array<number>(16).fill(0)]);
const ascii = (text: string, offset = 0) => {
  const b = Buffer.alloc(16);
  b.write(text, offset, 'latin1');
  return b;
};

describe('sniffContainer', () => {
  it.each([
    ['WebM / Matroska', head(0x1a, 0x45, 0xdf, 0xa3), 'matroska'],
    ['Ogg', ascii('OggS'), 'ogg'],
    ['MP4 / M4A', ascii('ftypisom', 4), 'mov'],
    ['QuickTime without ftyp', ascii('moov', 4), 'mov'],
    ['MP3 with ID3 tag', ascii('ID3'), 'mp3'],
    ['MP3 frame', head(0xff, 0xfb), 'mp3'],
    ['JPEG', head(0xff, 0xd8, 0xff, 0xe0), 'jpeg_pipe'],
    ['AAC (ADTS)', head(0xff, 0xf1), 'aac'],
  ])('recognises %s', (_name, bytes, expected) => {
    expect(sniffContainer(bytes)).toBe(expected);
  });

  it('recognises WAV', () => {
    const b = ascii('RIFF');
    b.write('WAVE', 8, 'latin1');
    expect(sniffContainer(b)).toBe('wav');
  });

  it.each([
    ['a Windows executable', ascii('MZ')],
    ['an HLS playlist', ascii('#EXTM3U')],
    ['text', ascii('hello world, this is not media')],
    ['a RIFF file that is not WAVE', ascii('RIFF')],
    ['a file that is too short', Buffer.from([0x1a, 0x45])],
  ])('rejects %s', (_name, bytes) => {
    expect(sniffContainer(bytes)).toBeNull();
  });
});
