'use client';
import { useEffect } from 'react';
import { countHit } from '@/telemetry';

/** counts one visit to the website, on whichever page it starts (not the admin) */
export function SiteHit() {
  useEffect(() => { if (!location.pathname.startsWith('/admin')) countHit(); }, []);
  return null;
}
