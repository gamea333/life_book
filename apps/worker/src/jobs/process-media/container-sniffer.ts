/** ffmpeg demuxers we accept; each is forced with `-f` so the file cannot pick another one. */
export type Demuxer = 'matroska' | 'mov' | 'ogg' | 'mp3' | 'wav' | 'aac' | 'jpeg_pipe';

/** Bytes needed to recognise every supported container. */
export const SNIFF_BYTES = 16;

const MP4_ATOMS = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip']);

/**
 * Names the container from a file's first bytes, or null if it is not one we accept. Probing
 * with a forced demuxer (instead of letting ffmpeg guess) keeps uploaded files from reaching
 * demuxers such as HLS or concat, which can read other files and network addresses.
 */
export function sniffContainer(head: Uint8Array): Demuxer | null {
  const b = Buffer.from(head.buffer, head.byteOffset, head.byteLength);
  if (b.length < 12) return null;
  if (b.readUInt32BE(0) === 0x1a45dfa3) return 'matroska'; // EBML: WebM, Matroska
  if (b.toString('latin1', 0, 4) === 'OggS') return 'ogg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (MP4_ATOMS.has(b.toString('latin1', 4, 8))) return 'mov'; // MP4, M4A, QuickTime
  if (b.readUIntBE(0, 3) === 0xffd8ff) return 'jpeg_pipe';
  if (b.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0) {
    // MPEG audio frames and AAC (ADTS) share a sync word; ADTS has layer bits 00.
    return ((b[1] ?? 0) & 0x06) === 0 ? 'aac' : 'mp3';
  }
  return null;
}
