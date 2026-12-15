import type { NextConfig } from 'next';

/* Two builds from the same code:
   - default: static export to out/ (plain files; what the test tools in tools/ use). No server, no admin, no player stats.
   - on Vercel (or DO_SERVER=1): the same game plus the files ending in .srv.ts / .srv.tsx, i.e. the /admin page and the
     /api routes that store player stats in MongoDB. */
const server = !!process.env.VERCEL || process.env.DO_SERVER === '1';

const nextConfig: NextConfig = {
  ...(server ? {} : { output: 'export' as const }),
  pageExtensions: server ? ['srv.tsx', 'srv.ts', 'tsx', 'ts'] : ['tsx', 'ts'],
  env: { NEXT_PUBLIC_STATS: server ? '1' : '' },
  images: { unoptimized: true },
  reactStrictMode: false,
};

export default nextConfig;
