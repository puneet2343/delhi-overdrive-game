import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Delhi Overdrive — open-world driving game in New Delhi',
  description:
    'Delhi Overdrive is a free 3D open-world browser game set around India Gate and Kartavya Path, New Delhi. Drive auto rickshaws, buses and bikes, walk the streets and escape the police. Plays on PC and phone.',
  keywords: ['Delhi Overdrive', 'Delhi game', 'India Gate game', 'open world browser game', 'auto rickshaw game', 'Indian driving game'],
  applicationName: 'Delhi Overdrive',
  openGraph: {
    title: 'Delhi Overdrive',
    description: 'Free 3D open-world driving game around India Gate, New Delhi. Runs in your browser.',
    type: 'website',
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
