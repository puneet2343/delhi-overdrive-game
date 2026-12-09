import type { NextConfig } from 'next';

// Static export: `next build` writes plain files to out/, which Vercel (or any host) serves.
const nextConfig: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  reactStrictMode: false,
};

export default nextConfig;
