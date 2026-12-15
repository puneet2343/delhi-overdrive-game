import { pageMeta } from '../../site';
import { Faq, PageLd, Play, Shot, type QA } from '../parts';

const TITLE = 'Auto Rickshaw Game Online: Drive a Delhi Auto Free in 3D';
export const metadata = pageMeta('/auto-rickshaw-game', TITLE,
  'Play a free 3D auto rickshaw game online. Drive a green and yellow Delhi auto through open-world traffic in your browser, with no download, on PC or phone.');

const FAQ: QA[] = [
  { q: 'Is this auto rickshaw game free to play online?', a: 'Yes. It runs in the browser, so there is nothing to download or install, and there is no charge.' },
  { q: 'Can I pick up passengers and earn fares?', a: 'Not yet. Today the auto is for free driving around the open world. There are no passenger missions so far.' },
  { q: 'Does the auto work on a phone?', a: 'Yes. Use the on-screen stick to steer and the BRAKE button to stop.' },
];

export default function Page() {
  return (
    <main>
      <PageLd path="/auto-rickshaw-game" title={TITLE} faq={FAQ} />
      <h1>Drive a Delhi auto rickshaw, free in your browser</h1>
      <p className="si-lead">In Delhi Overdrive you can take the green and yellow auto you see on every Delhi road and drive it anywhere on the map.</p>
      <Play>Drive an auto now</Play>
      <Shot first src="/pages/auto.webp" alt="Player driving a green and yellow auto rickshaw in a 3D Delhi game" caption="Driving an auto near Parliament House." />

      <h2>How the auto drives</h2>
      <p>It behaves like the real three-wheeler: small engine, four gears, one wheel in front. It takes about 16 seconds to reach 60 km/h, so you plan ahead instead of racing. It turns in very little space, which helps when the road is blocked.</p>
      <p>Take corners gently. With a single front wheel and a light body, an auto leans early and loses grip sooner than a car.</p>

      <h2>How to find and start one</h2>
      <ol>
        <li>Start a New Game and walk to the road outside Parliament House.</li>
        <li>Autos are a regular part of the traffic. Wait for one to slow down near you.</li>
        <li>Stand close and hold E to stop it, then press E to get in. On a phone, use ENTER.</li>
        <li>W is the accelerator, S is the brake and H is the horn.</li>
      </ol>
      <p>If a police car is close when you take someone else&apos;s auto, you get a wanted star. Check the road first.</p>

      <Faq title="Auto game questions" items={FAQ} />
      <p>Want something bigger or faster? See the <a href="/indian-bus-game">bus</a>, the <a href="/indian-bike-game">bikes</a> or <a href="/indian-driving-game">all the cars</a>.</p>
      <Play />
    </main>
  );
}
