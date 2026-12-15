import type { MetadataRoute } from 'next';
import { PAGES, SITE, UPDATED } from './site';

export const dynamic = 'force-static';

const IMAGES: Record<string, string[]> = {
  '/': ['/opengraph-image.png'],
  '/delhi-game': ['/cine/parliament.webp', '/cine/car.webp'],
  '/indian-driving-game': ['/cine/car.webp'],
  '/places': ['/cine/parliament.webp', '/cine/flag.webp', '/cine/flyover.webp'],
  '/hi': ['/cine/parliament.webp', '/cine/car.webp'],
};

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', ...PAGES.map((p) => p.path)].map((path) => ({
    url: `${SITE}${path}`,
    lastModified: UPDATED,
    ...(IMAGES[path] ? { images: IMAGES[path].map((i) => `${SITE}${i}`) } : {}),
  }));
}
