import type { MetadataRoute } from 'next';
import { publicOrigin } from '@/lib/public-origin';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', '/courses', '/learn/', '/my-reports', '/reset-password', '/teacher'],
    },
    sitemap: `${publicOrigin()}/sitemap.xml`,
  };
}
