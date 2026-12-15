import type { MetadataRoute } from 'next';
import { PAGES, SITE, UPDATED } from './site';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ path: '/', images: ['/opengraph-image.png'] }, ...PAGES].map(({ path, images }) => ({
    url: `${SITE}${path}`,
    lastModified: UPDATED,
    ...(images.length ? { images: images.map((i) => `${SITE}${i}`) } : {}),
  }));
}
