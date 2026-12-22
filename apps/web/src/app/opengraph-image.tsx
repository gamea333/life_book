import { ImageResponse } from 'next/og';
import { AppIcon } from '@/modules/brand/app-icon';

export const alt = 'Lifebook: talk about your day, keep it as a page';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The picture shown when someone shares the link. */
export default function OpenGraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 80,
        background: '#fcfbf8',
        color: '#211b16',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 24, fontSize: 44 }}>
        <AppIcon size={84} />
        Lifebook
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', fontSize: 84, lineHeight: 1.1 }}>
        <span>Talk about your day.</span>
        <span>Keep it as a page.</span>
      </div>
      <div style={{ display: 'flex', fontSize: 34, color: '#61574e' }}>
        A private diary for your voice, video, photos and writing
      </div>
    </div>,
    size,
  );
}
