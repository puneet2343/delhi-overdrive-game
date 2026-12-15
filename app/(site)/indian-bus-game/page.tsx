import { pageMeta } from '../../site';
import { Faq, PageLd, Play, Shot, type QA } from '../parts';

const TITLE = 'Indian Bus Game Online: Drive a Delhi City Bus Free';
export const metadata = pageMeta('/indian-bus-game', TITLE,
  'Play a free Indian bus game online. Drive a full-size city bus on New Delhi roads in 3D, in your browser on PC or phone, with no download.');

const FAQ: QA[] = [
  { q: 'Is this a full bus simulator?', a: 'No. It is an open-world game with a drivable city bus. The weight, braking and slow pull-away are modelled, but there are no routes, stops or tickets.' },
  { q: 'Can I play the bus game on a PC without installing it?', a: 'Yes. It runs in Chrome, Edge, Firefox or Safari.' },
  { q: 'Can I drive from Delhi to another city?', a: 'No. The map covers the Parliament area, Connaught Place and the Shivaji Flyover in New Delhi.' },
];

export default function Page() {
  return (
    <main>
      <PageLd path="/indian-bus-game" title={TITLE} faq={FAQ} />
      <h1>Drive a Delhi city bus in your browser</h1>
      <p className="si-lead">Delhi Overdrive lets you take the wheel of a city bus and work it through New Delhi traffic. It is free and needs no download.</p>
      <Play>Drive the bus</Play>
      <Shot first src="/pages/bus.webp" alt="Blue city bus driving on a New Delhi road in a free online Indian bus game" caption="The city bus on its way through New Delhi." />

      <h2>What driving the bus is like</h2>
      <p>The bus is over ten metres long and weighs more than fourteen tonnes. It needs about 22 seconds to reach 60 km/h and tops out a little above 70. Stopping takes planning too.</p>
      <p>The back end cuts in when you turn. Swing wide, then steer, or the rear wheels climb the pavement.</p>

      <h2>Good roads for a bus</h2>
      <ul>
        <li><strong>Connaught Place ring:</strong> one long, steady curve. The best place to learn.</li>
        <li><strong>Shivaji Flyover:</strong> a straight climb that shows how heavy the bus is.</li>
        <li><strong>The roundabouts near Parliament:</strong> tight, and the real test.</li>
      </ul>

      <h2>Getting a bus</h2>
      <p>Buses drive in normal traffic on the wider roads. Stand near one that is moving slowly, hold E to stop it, then press E to get in. On a phone, use ENTER.</p>

      <Faq title="Bus game questions" items={FAQ} />
      <p>Prefer something smaller? Try <a href="/auto-rickshaw-game">the auto rickshaw</a>. For the roads themselves, read <a href="/places">the places in the game</a>.</p>
      <Play />
    </main>
  );
}
