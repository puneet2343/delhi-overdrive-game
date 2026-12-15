// Gameplay pictures for the reading pages: the player driving each kind of vehicle. Hidden Chrome
// on the real GPU. Saves several candidates per subject as PNG; pick by eye, then convert to public/pages/*.webp.
// Usage: node tools/seo-shots.mjs <outDir> <shotDir> [auto,bike,bus,sport,police]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const [outDir = 'out', shotDir = 'shots-seo', which = 'auto,bike,bus,sport,police'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const root = path.resolve(outDir);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 300000,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('ERR', e.message));
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.evaluate(() => {
    const g = window.__game;
    g.applyGraphics({ ...g.gfx, preset: 'ultra', renderScale: 1, dynamicRes: false, textures: 3, shadows: 3, shadowDist: 80, aa: 'msaa', ao: 2, reflections: 2, post: 2, lod: 3, viewDist: 3, fpsLimit: 0 });
  });
  await page.$eval('#play', (b) => b.click());
  await sleep(5000);
  await page.addStyleTag({ content: '#guide,#toast,#banner,#hint,#bars{display:none!important}' });
  for (const kind of which.split(',')) for (let n = 0; n < 5; n++) {
    const info = await page.evaluate(async (type) => {
      const g = window.__game, pl = g.player, tr = g.traffic;
      g.introT = -1; g.playerHp = 100; g.police.addStar = () => {};
      if (pl.vehicle) { const o = pl.vehicle; g.exitVehicle(); tr.remove(o); }
      await new Promise((r) => setTimeout(r, 1200));
      let v = null;
      for (let i = 0; i < 80 && !v; i++) v = tr.spawnOne(pl.x, pl.z, 20, 400, type, false, 25);
      if (!v) return null;
      g.enterVehicle(v);
      return { model: v.model, x: Math.round(v.x), z: Math.round(v.z) };
    }, kind);
    console.log(kind, n, JSON.stringify(info));
    if (!info) continue;
    await sleep(1800);
    await page.keyboard.down('KeyW');
    await sleep(kind === 'sport' ? 700 : 1300);
    await page.screenshot({ path: path.join(shotDir, `${kind}_${n}_back.png`) });
    await page.evaluate((s) => { window.__game.camYaw += s; }, n % 2 ? 0.75 : -0.75);
    await sleep(350);
    await page.screenshot({ path: path.join(shotDir, `${kind}_${n}_side.png`) });
    await page.keyboard.up('KeyW');
  }
} finally { await browser.close(); server.close(); }
