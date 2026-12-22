import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/** Only the public pages are worth finding; diaries need a session anyway. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/diaries', '/settings', '/dev', '/v1'] },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
