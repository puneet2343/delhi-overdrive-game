import { EN_HI, pageMeta } from '../../site';
import { Faq, PageLd, Play, Shot, type QA } from '../parts';

const TITLE = 'Delhi Game: Free 3D Open-World Game Set in New Delhi';
export const metadata = pageMeta('/delhi-game', TITLE,
  'Play a free Delhi game in your browser. Drive past Parliament House, around Connaught Place and over the Shivaji Flyover. No download, works on PC and phone.', EN_HI);

const FAQ: QA[] = [
  { q: 'Is Delhi Overdrive free?', a: 'Yes. The whole game is free, with no account and no payment needed to play.' },
  { q: 'Do I need to download or install it?', a: 'No. It opens in the browser. The first visit loads about 100 MB of game files, and later visits start faster because the browser keeps them.' },
  { q: 'Can I play it on a phone?', a: 'Yes. On-screen controls appear by themselves on phones and tablets. A recent phone and a Wi-Fi connection for the first load give the best result.' },
  { q: 'Which parts of Delhi are in the game?', a: 'The Parliament House area, Connaught Place and the Shivaji Flyover. They are placed closer together than in real life and joined by short roads. The rest of Delhi is not in the game yet.' },
  { q: 'Is it multiplayer?', a: 'No. It is a single-player game, and your progress is saved in your own browser.' },
];

export default function Page() {
  return (
    <main>
      <PageLd path="/delhi-game" title={TITLE} faq={FAQ} />
      <h1>A Delhi game you can play in your browser</h1>
      <p className="si-lead">Delhi Overdrive is a free 3D open-world game set in New Delhi. You start outside Parliament House, take any car you like, and go wherever the roads take you.</p>
      <Play />
      <Shot first src="/cine/parliament.webp" alt="New Parliament House in Delhi Overdrive, a triangular sandstone building with the Indian flag" caption="Parliament House (Sansad Bhavan) in the game." />

      <h2>What you can do</h2>
      <ul>
        <li>Drive <a href="/indian-driving-game">hatchbacks, SUVs, luxury cars and supercars</a>, <a href="/indian-bike-game">motorbikes</a>, <a href="/indian-bus-game">buses</a> and <a href="/auto-rickshaw-game">auto rickshaws</a>.</li>
        <li>Walk the pavements, and go inside Parliament House.</li>
        <li>Fly a helicopter over the city, and jump out with a parachute.</li>
        <li>Get into trouble and try to <a href="/delhi-police-game">lose the police</a> as your wanted stars go up.</li>
        <li>Switch between day and night, and play as a passer-by standing near you.</li>
      </ul>

      <h2>What makes it feel like Delhi</h2>
      <p>The road layout comes from OpenStreetMap, so Connaught Place has its real rings and spokes. Traffic keeps to the left. Green and yellow autos share the road with delivery riders, app cabs and city buses, and green direction boards hang over the bigger roads.</p>
      <Shot src="/cine/car.webp" alt="Green and yellow auto rickshaw on a New Delhi road in Delhi Overdrive" caption="A Delhi auto in afternoon traffic." />
      <p>Read more about <a href="/places">the Delhi places in the game</a>, or see <a href="/how-to-play">all the controls</a>.</p>

      <Faq title="Questions about the game" items={FAQ} />
      <Play>Start driving in Delhi</Play>
    </main>
  );
}
