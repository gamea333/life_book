import type { MetadataRoute } from 'next';
import { SITE_DESCRIPTION } from '@/lib/site';

/** Lets phones and computers install Lifebook as an app; it opens on quick capture. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Lifebook',
    short_name: 'Lifebook',
    description: SITE_DESCRIPTION,
    id: '/diaries',
    start_url: '/diaries',
    display: 'standalone',
    background_color: '#fcfbf8',
    theme_color: '#fcfbf8',
    icons: [
      { src: '/app-icon/192', sizes: '192x192', type: 'image/png' },
      { src: '/app-icon/512', sizes: '512x512', type: 'image/png' },
      { src: '/app-icon/512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
