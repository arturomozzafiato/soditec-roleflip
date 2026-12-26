import type { MetadataRoute } from 'next';
import { publicOrigin } from '@/lib/public-origin';

export const dynamic = 'force-dynamic';

// Only pages a visitor can read without signing in.
export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/demo'].map((path) => ({ url: publicOrigin() + path }));
}
