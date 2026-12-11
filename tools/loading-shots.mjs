// Loading-screen pictures from the real game: runs the build on the real GPU (Ultra), lets the menu director play its
// shots, and grabs each shot at its best moment (mid-shot, no fade). Writes public/cine/<shot>.webp + clips.json.
// Usage: node tools/loading-shots.mjs <outDir> [publicDir=public]   (port 4397, never 3000-3010)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';

const [outDir = 'out', pub = 'public'] = process.argv.slice(2);
const root = path.resolve(outDir);
const dest = path.join(pub, 'cine');
fs.mkdirSync(dest, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(path.join(root, p));
  if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.stat(f, (e, st) => { if (e || !st.isFile()) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'content-length': st.size }); fs.createReadStream(f).pipe(res); });
}).listen(4397);

// where each shot is, for the caption (checked against the pictures)
const CAPTION = {
  parliament: { place: 'Sansad Bhavan', sub: 'Parliament House · New Delhi' },
  car: { place: 'New Delhi', sub: 'Afternoon traffic' },
  hero: { place: 'Puneet Superstar', sub: 'Sansad Bhavan · New Delhi' },
  flyover: { place: 'The Flyover', sub: 'New Delhi' },
  flag: { place: 'Connaught Place', sub: 'Central Park · New Delhi' },
};
const ORDER = ['parliament', 'car', 'flyover', 'hero', 'flag'];

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--window-size=1920,1080'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080 });
  await page.goto('http://localhost:4397/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 240000 });
  await page.addStyleTag({ content: '#mainmenu,.menu-scrim,#hud,#toast,#banner{display:none!important}' });
  await page.evaluate(async () => {
    const g = window.__game;
    const u = { ...g.gfx, preset: 'ultra', renderScale: 1, dynamicRes: false, textures: 3, shadows: 3, shadowDist: 80, aa: 'msaa', ao: 2, reflections: 2, post: 2, lod: 3, viewDist: 3, fpsLimit: 0 };
    g.applyGraphics(u);
  });
  await sleep(6000);   // textures re-upload, reflections settle
  const got = {};
  const t0 = Date.now();
  while (Object.keys(got).length < ORDER.length && Date.now() - t0 < 8 * 60000) {
    const s = await page.evaluate(() => { const d = window.__game.director; return d.shot ? { name: d.shot.name, t: d.t, dur: d.shot.dur, fade: d.fade } : null; });
    if (s && ORDER.includes(s.name) && !got[s.name] && s.fade < 0.01 && s.t > s.dur * 0.42 && s.t < s.dur * 0.62) {
      const png = await page.screenshot({ type: 'png' });
      const file = `${s.name}.webp`;
      await sharp(png).webp({ quality: 84, effort: 5 }).toFile(path.join(dest, file));
      got[s.name] = file;
      console.log('shot', s.name, s.t.toFixed(1));
    }
    await sleep(120);
  }
  const clips = ORDER.filter((n) => got[n]).map((n) => ({ poster: `/cine/${got[n]}`, ...CAPTION[n] }));
  fs.writeFileSync(path.join(dest, 'clips.json'), JSON.stringify({ clips }, null, 1));
  console.log('wrote', clips.length, 'pictures');
} finally {
  await browser.close();
  server.close();
}
