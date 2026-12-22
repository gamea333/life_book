import { PHOTO_LIMITS } from '@lifebook/shared';

/** Longest side of a saved photo; the server keeps the same size. */
const MAX_SIDE = 2048;

/** The largest size with the same shape that fits in a square of `max`; never enlarges. */
export function fitWithin(width: number, height: number, max: number) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Redraws a chosen picture as an upright JPEG of a reasonable size (ENT-14). Uploads stay small,
 * any format this browser can show works, and the place where it was taken never leaves the device.
 */
export async function preparePhoto(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, MAX_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser cannot draw pictures');
    // JPEG has no transparency; without this, clear areas turn black.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const photo = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, PHOTO_LIMITS.mimeTypes[0], 0.85);
    });
    if (!photo) throw new Error('The picture could not be saved');
    return photo;
  } finally {
    URL.revokeObjectURL(url);
  }
}
