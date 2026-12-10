import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  // absolute URLs for the link-preview picture (app/opengraph-image.png, app/twitter-image.png)
  metadataBase: new URL('https://delhioverdrive.vercel.app'),
  title: 'Delhi Overdrive — open-world driving game in New Delhi',
  description:
    'Delhi Overdrive is a free 3D open-world browser game in New Delhi: Sansad Bhavan (Parliament House), Connaught Place and the Shivaji Flyover. Drive luxury cars and bikes, fly a helicopter, walk the streets and escape the Delhi Police. Plays on PC and phone.',
  keywords: ['Delhi Overdrive', 'Delhi game', 'Connaught Place game', 'Parliament House Delhi game', 'open world browser game', 'Indian driving game'],
  applicationName: 'Delhi Overdrive',
  openGraph: {
    title: 'Delhi Overdrive',
    description: 'Free 3D open-world game around Parliament House and Connaught Place, New Delhi. Runs in your browser.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Delhi Overdrive',
    description: 'Free 3D open-world game around Parliament House and Connaught Place, New Delhi. Runs in your browser.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#1b1410',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
