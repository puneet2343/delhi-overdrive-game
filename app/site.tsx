import type { Metadata } from 'next';

/** The public address. When the game moves to its own domain, change it here only. */
export const SITE = 'https://delhioverdrive.vercel.app';
export const NAME = 'Delhi Overdrive';
export const AUTHOR = { name: 'Puneet', url: 'https://portfolio-gilt-six-32.vercel.app' };
/** Last real change to the text of the information pages (sitemap). Update it when the text changes. */
export const UPDATED = '2026-12-15';

export const PAGES = [
  { path: '/delhi-game', label: 'Delhi game' },
  { path: '/indian-driving-game', label: 'Indian driving game' },
  { path: '/places', label: 'Places in the game' },
  { path: '/how-to-play', label: 'How to play' },
  { path: '/hi', label: 'हिन्दी' },
] as const;

const OG_IMAGE = { url: '/opengraph-image.png', width: 1200, height: 630, alt: 'Delhi Overdrive, an open-world game in New Delhi' };

export function pageMeta(path: string, title: string, description: string, languages?: Record<string, string>): Metadata {
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: path, ...(languages ? { languages } : {}) },
    openGraph: { title, description, url: path, siteName: NAME, type: 'article', locale: path === '/hi' ? 'hi_IN' : 'en_IN', images: [OG_IMAGE] },
    twitter: { card: 'summary_large_image', title, description, images: [OG_IMAGE] },
  };
}

/** The English and Hindi versions of the same page (hreflang). */
export const EN_HI = { en: '/delhi-game', hi: '/hi', 'x-default': '/delhi-game' };

/** Structured data for search engines. Only facts that are true of the game: no ratings or reviews. */
export function JsonLd({ data }: { data: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }} />;
}

export const AUTHOR_LD = { '@type': 'Person', '@id': `${SITE}/#author`, name: AUTHOR.name, jobTitle: 'Game Developer', url: AUTHOR.url };

export const SITE_LD = {
  '@type': 'WebSite', '@id': `${SITE}/#site`, url: `${SITE}/`, name: NAME, inLanguage: ['en', 'hi'], publisher: { '@id': `${SITE}/#author` },
};

export const GAME_LD = {
  '@type': ['VideoGame', 'WebApplication'],
  '@id': `${SITE}/#game`,
  name: NAME,
  url: `${SITE}/`,
  description: 'Free 3D open-world driving game set in New Delhi, played in the web browser.',
  image: `${SITE}/opengraph-image.png`,
  screenshot: [`${SITE}/cine/parliament.webp`, `${SITE}/cine/car.webp`, `${SITE}/cine/flag.webp`],
  genre: ['Open world', 'Driving', 'Action'],
  gamePlatform: ['Web browser', 'PC', 'Mobile phone'],
  applicationCategory: 'GameApplication',
  operatingSystem: 'Any (modern web browser with WebGL)',
  browserRequirements: 'Requires JavaScript and WebGL',
  playMode: 'https://schema.org/SinglePlayer',
  inLanguage: 'en',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR', availability: 'https://schema.org/InStock' },
  author: { '@id': `${SITE}/#author` },
};
