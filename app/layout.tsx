import type { Metadata, Viewport } from 'next';
import { Barlow_Condensed, Inter } from 'next/font/google';
import { AUTHOR, NAME, SITE } from './site';
import { SiteHit } from './ui/hit';
import './globals.css';

// display face for titles and numbers, a clean sans for everything else (self-hosted by Next at build time)
const display = Barlow_Condensed({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-display', display: 'swap' });
const ui = Inter({ subsets: ['latin'], variable: '--font-ui', display: 'swap' });

export const metadata: Metadata = {
  // absolute URLs for the link-preview picture (app/opengraph-image.png, app/twitter-image.png)
  metadataBase: new URL(SITE),
  title: 'Delhi Overdrive: Free Delhi Open-World Driving Game Online',
  description:
    'Free 3D Delhi driving game in your browser. Explore Parliament House and Connaught Place by car, bike, auto or helicopter. No download, on PC and phone.',
  applicationName: NAME,
  authors: [AUTHOR],
  creator: AUTHOR.name,
  category: 'games',
  verification: { google: 'pY5GFAI9NcC4i3_ZB6ZCvzAMM1Hg1Tzs-3fYoH7-JSg' },   // Google Search Console ownership: keep it, removing it loses access
  robots: { index: true, follow: true, 'max-image-preview': 'large' },
  openGraph: {
    title: 'Delhi Overdrive: free open-world game in New Delhi',
    description: 'Free 3D open-world game around Parliament House and Connaught Place, New Delhi. Runs in your browser.',
    type: 'website',
    url: '/',
    siteName: NAME,
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Delhi Overdrive: free open-world game in New Delhi',
    description: 'Free 3D open-world game around Parliament House and Connaught Place, New Delhi. Runs in your browser.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#0d0f12',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${ui.variable}`}>
      <body>{children}<SiteHit /></body>
    </html>
  );
}
