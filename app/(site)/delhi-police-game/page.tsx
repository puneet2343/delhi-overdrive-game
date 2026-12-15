import { pageMeta } from '../../site';
import { Faq, PageLd, Play, Shot, type QA } from '../parts';

const TITLE = 'Delhi Police Game Online: Free 3D Police Chase Game';
export const metadata = pageMeta('/delhi-police-game', TITLE,
  'A free online police chase game set in New Delhi. Collect up to five wanted stars and try to escape the police by car, bike or on foot. No download.');

const FAQ: QA[] = [
  { q: 'Can I play as a police officer?', a: 'No. You play on the other side: the police chase you. You can drive a police car, but taking one gives you two wanted stars.' },
  { q: 'Is this an official Delhi Police game?', a: 'No. It is a work of fiction by an independent developer and has no connection with Delhi Police.' },
  { q: 'Is the police game free?', a: 'Yes, and it runs in the browser with no download.' },
];

export default function Page() {
  return (
    <main>
      <PageLd path="/delhi-police-game" title={TITLE} faq={FAQ} />
      <h1>A police chase game on the streets of Delhi</h1>
      <p className="si-lead">Break the law in Delhi Overdrive and the police come looking for you. Lose them, or get busted.</p>
      <Play>Play the chase</Play>
      <Shot first src="/pages/police.webp" alt="Police car on a New Delhi road in a free online police chase game" caption="A police car on the road in the game." />

      <h2>How wanted stars work</h2>
      <ul>
        <li><strong>1 star:</strong> hitting a pedestrian, firing a gun where someone can see or hear it, or taking a car in front of the police.</li>
        <li><strong>2 stars:</strong> stealing or ramming a police car, or destroying a vehicle.</li>
        <li><strong>3 stars and more:</strong> attacking officers. Five is the maximum.</li>
      </ul>

      <h2>You have a short head start</h2>
      <p>Someone has to call the police first. With one star early in the game, the first car can take up to 45 seconds to reach you. With more stars they come much faster.</p>

      <h2>How to escape</h2>
      <p>The police go to the last place they knew you were. Leave that area straight away, take a few turns and stay away from patrol cars. When the stars clear, you have lost them.</p>
      <p>A fast car helps on the flyover. A <a href="/indian-bike-game">motorbike</a> is better in traffic.</p>

      <Faq title="Police game questions" items={FAQ} />
      <p>More about <a href="/delhi-game">the full Delhi game</a> and <a href="/how-to-play">its controls</a>.</p>
      <Play />
    </main>
  );
}
