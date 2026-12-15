import type { Metadata } from 'next';
import GameView from './GameView';
import { AUTHOR_LD, GAME_LD, JsonLd, SITE_LD } from './site';

export const metadata: Metadata = { alternates: { canonical: '/' } };

export default function Page() {
  return (
    <>
      <JsonLd data={{ '@context': 'https://schema.org', '@graph': [SITE_LD, AUTHOR_LD, GAME_LD] }} />
      <GameView />
    </>
  );
}
