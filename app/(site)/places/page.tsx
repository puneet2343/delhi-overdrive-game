import { pageMeta } from '../../site';
import { PageLd, Play, Shot } from '../parts';

const TITLE = 'Delhi Places in the Game: Parliament, Connaught Place, Flyover';
export const metadata = pageMeta('/places', TITLE,
  'The real New Delhi places you can visit in Delhi Overdrive: Parliament House, Connaught Place with Central Park, and the Shivaji Flyover.');

export default function Page() {
  return (
    <main>
      <PageLd path="/places" title={TITLE} />
      <h1>The Delhi places you can visit in the game</h1>
      <p className="si-lead">Delhi Overdrive builds a few places in detail instead of a large empty map. Each one is based on a real part of New Delhi.</p>

      <h2 id="parliament-house">Parliament House (Sansad Bhavan)</h2>
      <Shot first src="/cine/parliament.webp" alt="Aerial view of the triangular new Parliament House, New Delhi, in the game" caption="The new building, with the edge of the older circular one at the lower left." />
      <p>India&apos;s new Parliament building opened in May 2023. It is triangular and stands beside the older circular Parliament House, which opened in 1927. In the game you start here. You can walk into the new building and see the Lok Sabha and Rajya Sabha chambers. The members you meet inside are fictional.</p>

      <h2 id="connaught-place">Connaught Place and Central Park</h2>
      <Shot src="/cine/flag.webp" alt="Indian flag over Central Park, Connaught Place, in Delhi Overdrive" caption="The flag at Central Park." />
      <p>Connaught Place, or CP, is the round shopping district in the middle of New Delhi. It was completed in the early 1930s and is officially named Rajiv Chowk. White colonnaded blocks stand in rings around Central Park. The game keeps the ring roads and the spokes, which makes CP a good place for laps.</p>

      <h2 id="shivaji-flyover">Shivaji Flyover</h2>
      <Shot src="/cine/flyover.webp" alt="Concrete flyover on pillars in New Delhi, seen from below in the game" caption="The flyover from below." />
      <p>This flyover is near Shivaji Stadium, a short way from Connaught Place. In the game you can drive over it or pass underneath.</p>

      <h2>How close is it to the real city?</h2>
      <p>Road shapes and building outlines start from OpenStreetMap data. The three areas sit closer together than in real life, so the drive between them is short. It is a game, not a navigation map.</p>
      <p>See what else you can do in <a href="/delhi-game">the Delhi game</a>.</p>
      <Play>Visit them now</Play>
    </main>
  );
}
