import { pageMeta } from '../../site';
import { Faq, PageLd, Play, Shot, type QA } from '../parts';

const TITLE = 'Indian Bike Game Online: Play Free in 3D, No Download';
export const metadata = pageMeta('/indian-bike-game', TITLE,
  'Play a free Indian bike game online with no download. Ride a motorbike or scooter through open-world New Delhi traffic in 3D, on PC or phone.');

const FAQ: QA[] = [
  { q: 'Can I play this bike game without downloading it?', a: 'Yes. Open the page and it loads in your browser. The first load is about 100 MB, then the browser keeps the files.' },
  { q: 'Is it online or offline?', a: 'You need the internet to open it the first time. It is a single-player game, so you never wait for other players.' },
  { q: 'Can I do bike races?', a: 'There are no set races yet. You ride freely in the open world.' },
];

export default function Page() {
  return (
    <main>
      <PageLd path="/indian-bike-game" title={TITLE} faq={FAQ} />
      <h1>An Indian bike game you can play online for free</h1>
      <p className="si-lead">Ride a motorbike or a scooter through New Delhi in an open 3D world. Nothing to download, no level to unlock first.</p>
      <Play>Start riding</Play>
      <Shot first src="/pages/bike.webp" alt="Motorbike rider on a wide New Delhi road in a free online Indian bike game" caption="Riding through New Delhi." />

      <h2>Motorbike or scooter?</h2>
      <p><strong>The motorbike</strong> is a light 135 cc class machine with five gears. It pulls away quicker than an auto or a bus and fits through gaps no car can use.</p>
      <p><strong>The scooter</strong> has no gears to think about. It is slower but very easy to place, so it suits a first ride.</p>

      <h2>Riding tips</h2>
      <ul>
        <li>Brake before you turn.</li>
        <li>Keep off the grass when you are in a hurry.</li>
        <li>Look behind with V before you change lanes.</li>
      </ul>

      <h2>Bike controls</h2>
      <p>On a keyboard, W is the throttle, S brakes, A and D steer, Space is the handbrake and C changes the camera. On a phone the stick and buttons appear on the screen. <a href="/how-to-play">See every control</a>.</p>

      <Faq title="Bike game questions" items={FAQ} />
      <p>You can switch to <a href="/auto-rickshaw-game">an auto rickshaw</a> or <a href="/indian-driving-game">a car</a> at any time in the same game.</p>
      <Play />
    </main>
  );
}
