import { pageMeta } from '../../site';
import { PageLd, Play, Shot } from '../parts';

const TITLE = 'Indian Driving Game Online: Cars, Bikes, Autos and Buses';
export const metadata = pageMeta('/indian-driving-game', TITLE,
  'A free Indian driving game for PC and phone browsers. Drive cars, bikes, auto rickshaws and buses through New Delhi traffic, with no download.');

export default function Page() {
  return (
    <main>
      <PageLd path="/indian-driving-game" title={TITLE} />
      <h1>An Indian driving game on the roads of New Delhi</h1>
      <p className="si-lead">Delhi Overdrive is an open-world driving game set in India. There is no track and no timer: pick a vehicle, join the traffic on the left, and drive.</p>
      <Play />
      <Shot first src="/cine/car.webp" alt="Auto rickshaw driving through New Delhi in an Indian driving game" caption="Autos are slow, light and quick to turn." />

      <h2>Vehicles you can drive</h2>
      <h3>Everyday cars</h3>
      <p>Hatchbacks and saloons like the ones you see at any Delhi signal. They are easy to control and good for learning the roads.</p>
      <h3>SUVs and luxury cars</h3>
      <p>Heavier and stronger. An SUV leans in fast corners and needs more room to stop.</p>
      <h3>Sports cars and supercars</h3>
      <p>The fastest way around the map. Use the handbrake to drift, and brake early.</p>
      <h3>Motorbikes and scooters</h3>
      <p>Narrow enough to slip between cars when the road is full.</p>
      <h3>Auto rickshaws and buses</h3>
      <p>An auto has three wheels and little power. A city bus is long and heavy, so corners need planning.</p>

      <h2>How the driving works</h2>
      <p>Each type of vehicle has its own weight, grip, braking and engine power. You can use the horn, headlights, indicators and hazard lights, open the doors, look behind you, and change the camera.</p>
      <p>Cause trouble near the police and they come after you. The more stars you collect, the harder they try.</p>

      <h2>What you need</h2>
      <ul>
        <li>A recent version of Chrome, Edge, Firefox or Safari, on a computer or a phone.</li>
        <li>Graphics acceleration switched on in the browser. The game checks this and tells you how to fix it.</li>
        <li>A good connection for the first load, about 100 MB.</li>
      </ul>
      <p>A short performance test picks suitable graphics settings the first time you play, and you can change them later. New here? Start with <a href="/how-to-play">how to play</a>, or read about <a href="/delhi-game">the Delhi game</a> as a whole.</p>
      <Play>Drive now</Play>
    </main>
  );
}
