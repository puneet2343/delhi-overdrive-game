import { pageMeta } from '../../site';
import { Faq, PageLd, Play, Shot, type QA } from '../parts';

const TITLE = 'Indian Open World Game Online: Free Browser Game for PC';
export const metadata = pageMeta('/indian-open-world-game', TITLE,
  'A free Indian open world game that runs in your browser. Explore New Delhi by car, bike, bus, helicopter or on foot. For PC and phone, no download.');

const FAQ: QA[] = [
  { q: 'Will it run on a low-end PC?', a: 'There is a Low preset for weaker computers, and a short test picks settings for you. Graphics acceleration must be on in the browser. In our test, a desktop with basic Intel UHD 770 graphics averaged 59 frames per second at 720p.' },
  { q: 'Is there a version for Android?', a: 'There is no app. Open the website in Chrome on your phone and it runs there with touch controls.' },
  { q: 'Does it have a story or missions?', a: 'Not yet. It is a free-roam game: you choose what to do.' },
  { q: 'Who made it?', a: 'One independent developer in India, Puneet.' },
];

export default function Page() {
  return (
    <main>
      <PageLd path="/indian-open-world-game" title={TITLE} faq={FAQ} />
      <h1>A free Indian open world game in your browser</h1>
      <p className="si-lead">Most open world games need a big download. Delhi Overdrive opens on a web page and puts you in New Delhi, free to walk, drive or fly.</p>
      <Play />
      <Shot first src="/pages/car.webp" alt="Sports car on a New Delhi road in a free Indian open world browser game" caption="Take any car and go." />

      <h2>Things to try in your first session</h2>
      <ul>
        <li>Walk into Parliament House and find the Lok Sabha chamber.</li>
        <li>Take a <a href="/auto-rickshaw-game">Delhi auto</a> around Connaught Place.</li>
        <li>Fly the helicopter, jump out and land on a roof with the parachute.</li>
        <li>Pick up a star and <a href="/delhi-police-game">escape the police</a>.</li>
        <li>Press N and drive the same roads at night.</li>
        <li>Stand next to a stranger and press Y to play as them.</li>
      </ul>

      <h2>Small map, real places</h2>
      <p>The map is compact on purpose. It has three New Delhi areas built from real road data: the Parliament estate, Connaught Place and the Shivaji Flyover. <a href="/places">See the places</a>.</p>

      <h2>PC and phone</h2>
      <p>On a PC you play with keyboard and mouse. On a phone the controls appear on the screen. Your progress is saved in the browser you play in, so it does not move between devices.</p>

      <Faq title="Open world game questions" items={FAQ} />
      <Play>Enter the city</Play>
    </main>
  );
}
