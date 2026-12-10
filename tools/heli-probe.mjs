// Helicopter + parachute probe on the real GPU (hidden Chrome), real keys.
// Usage: node tools/heli-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'helishots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4338);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Helicopter: spool + climb (SPACE), forward flight (W), hands-off hover,
// jump out (E) with the parachute, glide, land. Usage: node tools/heli-probe.mjs <outDir> <shotDir>
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4338/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await sleep(5000);
  const st = () => page.evaluate(() => {
    const g = window.__game, pl = g.player, v = pl.vehicle ?? window.__heli;
    const gr = Math.max(g.world.heightAt(pl.x, pl.z, pl.y), g.world.roofAt(pl.x, pl.z, pl.y));
    return { alt: +(pl.y - gr).toFixed(1), kmh: Math.round(pl.speed * 3.6), inHeli: pl.vehicle === window.__heli, rpm: +(v.rpm ?? 0).toFixed(2), heliY: +v.y.toFixed(1),
      chute: g.chute ? g.chute.phase + ':' + g.chute.k.toFixed(2) : null, hp: Math.round(g.playerHp), down: g.downT >= 0, vy: g.chute ? +g.chute.vy.toFixed(1) : +(v.vy ?? 0).toFixed(1) };
  });
  await page.evaluate(() => { const g = window.__game; const h = g.traffic.vehicles.find((v) => v.type === 'heli'); window.__heli = h; g.police.addStar = () => {}; g.enterVehicle(h); });
  const out = {};
  await sleep(500);
  await page.keyboard.down('Space'); await sleep(3000); out.space3s = await st(); await sleep(3000); out.space6s = await st(); await page.keyboard.up('Space');
  await page.screenshot({ path: `${shotDir}/h1_climb.png` });
  await page.keyboard.down('KeyW'); await sleep(4000); out.forward4s = await st(); await page.keyboard.up('KeyW');
  await sleep(3000); out.handsOff3s = await st();
  await page.keyboard.down('Space'); await sleep(9000); await page.keyboard.up('Space'); out.higher = await st();
  await page.keyboard.press('KeyE'); await sleep(900); out.jump0_9s = await st();
  await page.screenshot({ path: `${shotDir}/h2_freefall.png` });
  await sleep(2600); out.jump3_5s = await st();
  await page.screenshot({ path: `${shotDir}/h3_canopy.png` });
  await page.keyboard.down('KeyD'); await sleep(1500); await page.keyboard.up('KeyD');
  await page.screenshot({ path: `${shotDir}/h4_turn.png` });
  let landed = null;
  for (let i = 0; i < 120; i++) { await sleep(500); const s = await st(); if (!s.chute) { landed = { ...s, secs: (i + 1) / 2 }; break; } }
  out.landed = landed;
  await sleep(800); await page.screenshot({ path: `${shotDir}/h5_landed.png` });
  out.heliAfter = await page.evaluate(() => { const h = window.__heli; return { y: +h.y.toFixed(1), airborne: h.airborne, wrecked: h.wrecked, rpm: +h.rpm.toFixed(2) }; });
  out.errors = errs.slice(0, 5);
  for (const [k, v] of Object.entries(out)) console.log(k.padEnd(10), JSON.stringify(v));
} finally { await browser.close(); server.close(); }
