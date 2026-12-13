/** Paths of the media tools (FFMPEG_PATH, FFPROBE_PATH). */
export interface MediaTools {
  ffmpeg: string;
  ffprobe: string;
}

export const DEFAULT_TOOLS: MediaTools = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' };
