import { AUTHOR, pageMeta } from '../../site';
import { PageLd } from '../parts';

const TITLE = 'Privacy Policy: What Delhi Overdrive Saves';
export const metadata = pageMeta('/privacy', TITLE,
  'What Delhi Overdrive saves when you play: IP address, city, device and play stats. Why it is saved, who sees it, and how to delete it yourself.');

// Keep this page true: it must match src/telemetry.ts, src/server/ingest.ts and src/server/db.ts.
export default function Page() {
  return (
    <main>
      <PageLd path="/privacy" title={TITLE} />
      <h1>Privacy Policy</h1>
      <p className="si-lead">When you press “Let’s start” and play, the game saves your IP address, city, device and play stats. You can delete them yourself at any time.</p>

      <h2>What is saved after you press “Let’s start”</h2>
      <ul>
        <li><b>Your IP address</b>, and the city, region and country it points to.</li>
        <li><b>Your device:</b> type and model, system, browser, graphics card, processor cores, memory, screen size, language, time zone and connection type.</li>
        <li><b>What you do in the game:</b> visits, play time, distance, top speed, vehicles, places, crimes, arrests, deaths, game speed, graphics setting and errors.</li>
        <li><b>The website you came from</b>, if your browser tells us.</li>
        <li><b>Your name</b>, only if you type one. It does not have to be your real name.</li>
        <li><b>A player number</b>, so your visits are counted together.</li>
      </ul>

      <h2>What is counted before that</h2>
      <p>Every visit to this website adds one to a count. To count different visitors, your IP address is turned into a scrambled code and only the code is kept, not the address. We also count how often the game menu is opened.</p>

      <h2>Why</h2>
      <p>To see how many people play, find and fix problems, and make the game better. If you come back with a cleared browser, your IP address and device are used to find your player number again.</p>

      <h2>Who sees it</h2>
      <p>The developer, <a href={AUTHOR.url}>{AUTHOR.name}</a>, on a page protected by a password. The website runs on Vercel and the data is stored with MongoDB Atlas, so these two companies handle it for us. It is not sold and not used for advertising.</p>

      <h2>How long it is kept, and how to delete it</h2>
      <p>It is kept until you delete it or the developer removes it. To delete it, open the game, choose “Player &amp; privacy” at the bottom of the main menu, then “Stop and delete my data”. Your player record and all your visits are removed at once. The visit counts stay, as they do not contain your address. The game asks again before you play next time.</p>

      <h2>On your own device</h2>
      <p>Your saved game, settings and player number are kept in your browser. Clearing your browser data removes them.</p>

      <p>Last changed on 16 December 2026.</p>
    </main>
  );
}
