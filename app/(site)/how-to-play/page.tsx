import { pageMeta } from '../../site';
import { ControlsBody } from '../../ui/screens';
import { PageLd, Play } from '../parts';

const TITLE = 'How to Play Delhi Overdrive: Controls and Tips';
export const metadata = pageMeta('/how-to-play', TITLE,
  'All Delhi Overdrive controls for keyboard and phone, with tips for driving, drifting, flying the helicopter and losing the police.');

export default function Page() {
  return (
    <main>
      <PageLd path="/how-to-play" title={TITLE} />
      <h1>How to play Delhi Overdrive</h1>
      <p className="si-lead">Move with W, A, S and D, look around with the mouse, and press E next to a vehicle to get in. That is enough to start.</p>
      <Play />

      <h2>All controls</h2>
      <ControlsBody />

      <h2>Your first five minutes</h2>
      <ol>
        <li>Choose New Game. You begin outside Parliament House.</li>
        <li>Walk up to a parked car and press E (ENTER on a phone) to get in.</li>
        <li>Drive to Connaught Place and do a lap of the circle.</li>
        <li>Press C to find the camera you like best, and N to see the city at night.</li>
      </ol>

      <h2>Driving tips</h2>
      <ul>
        <li>To drift, turn into a corner and pull the handbrake (Space).</li>
        <li>Slow down before the corner, not in it. Heavy vehicles need much more room.</li>
        <li>To stop a car that is moving, stand near it and hold E.</li>
      </ul>

      <h2>Flying the helicopter</h2>
      <p>Space climbs and Shift descends. W and S move you forward and back, A and D turn. Press E in the air to jump out, then Space to open the parachute.</p>

      <h2>Losing the police</h2>
      <p>Get away from the police cars and stay away until the stars clear. If they catch you, you are busted.</p>

      <h2>Saving</h2>
      <p>The game saves every 15 seconds in your browser. Choose Continue in the menu to carry on. Clearing your browser data removes the save.</p>

      <h2>If the game runs slowly</h2>
      <p>Open Graphics &amp; Settings and choose a lower preset. If it is still slow, check that graphics acceleration is on in your browser settings, and close other heavy tabs.</p>
    </main>
  );
}
