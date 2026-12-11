// Headless smoke test: serves out/, drives the game in hidden Edge/Chrome, saves screenshots.
// Usage: node tools/headless-test.mjs <outDir> <screenshotDir>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const [outDir = 'out', shotDir = 'shots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(outDir, p);
  if (!f.startsWith(path.resolve(outDir)) && !path.resolve(f).startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404).end('nf'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data);
  });
}).listen(4317);

const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({
  executablePath: exe, headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
});
const log = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = {};
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => log.push('pageerror: ' + e.message));
  await page.setViewport({ width: 1280, height: 720 });
  const t0 = Date.now();
  await page.goto('http://localhost:4317/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 180000 });
  report.loadSeconds = (Date.now() - t0) / 1000;
  await page.screenshot({ path: `${shotDir}/0_start.png` });
  await page.click('#play');
  await sleep(2500);
  const G = (fn) => page.evaluate(fn);
  report.stats = await G(() => {
    const g = window.__game;
    return { vehicles: g.traffic.vehicles.length, peds: g.peds.length, trees: g.world.treeCount, edges: g.world.edges.length, nodes: g.world.nodes.length, bridges: g.world.bridges.length, place: document.getElementById('place').textContent };
  });
  await page.screenshot({ path: `${shotDir}/1_on_foot.png` });

  // walk forward a bit, then get into the nearest vehicle
  await page.keyboard.down('w'); await sleep(1200); await page.keyboard.up('w');
  report.beforeEnter = await G(() => { const g = window.__game, pl = g.player; const n = g.nearestVehicle(5);
    const ds = g.traffic.vehicles.map((v) => [v.type, Math.round(Math.hypot(v.x - pl.x, v.z - pl.z) * 10) / 10]).sort((a, b) => a[1] - b[1]).slice(0, 3);
    return { near: n?.type ?? null, closest: ds, mode: g.mode ?? null, hint: document.getElementById('hint')?.textContent ?? null }; });
  await page.keyboard.press('e');
  // getting in is a walk to the door, door open, climb in: wait for it (the software renderer runs the clock slowly)
  for (let i = 0; i < 180 && !(await G(() => !!window.__game.player.vehicle)); i++) await sleep(500);
  report.entered = await G(() => window.__game.player.vehicle?.type ?? null);
  await page.keyboard.down('w'); await sleep(5000);
  report.speedKmh = await G(() => Math.round(Math.abs(window.__game.player.vehicle?.speed ?? 0) * 3.6));
  await page.screenshot({ path: `${shotDir}/2_driving.png` });
  await page.keyboard.up('w');

  // photo stops: teleport the player's vehicle (or player) and frame the camera
  const photo = async (name, x, z, h, settle = 1500) => {
    await page.evaluate((x, z, h) => {
      const g = window.__game, v = g.player.vehicle;
      if (v) { v.x = x; v.z = z; v.h = h; v.speed = 0; }
      g.player.x = x; g.player.z = z; g.player.h = h; g.camYaw = h; g.camera.position.set(0, 0, 0);
    }, x, z, h);
    await sleep(settle);
    await page.screenshot({ path: `${shotDir}/${name}.png` });
  };
  const ax = await G(() => ({ a: Math.atan2(47.7, 899) }));
  const axisZ = (x) => -12 + Math.tan(ax.a) * (x + 180);
  await photo('3_india_gate', -110, axisZ(-110), ax.a);
  await photo('4_rashtrapati_bhavan', -2500, axisZ(-2500), ax.a + Math.PI);
  await photo('5_connaught_side', 300, -700, -Math.PI / 2);
  report.placeAtGate = await G(() => window.__game.world.placeName(0, 0));

  // police chase
  await photo('6_pre_chase', -400, axisZ(-400), ax.a, 300);
  await G(() => window.__game.crime(3, 'test'));
  await page.keyboard.down('w'); await sleep(6000); await page.keyboard.up('w');
  report.police = await G(() => ({ stars: window.__game.police.stars, chasers: window.__game.police.chasers.length, fps: Math.round(window.__game.fps) }));
  await page.screenshot({ path: `${shotDir}/7_chase.png` });

  // exit vehicle
  await G(() => { const v = window.__game.player.vehicle; if (v) v.speed = 0; });
  await page.keyboard.press('e');
  // the car brakes to a stop, the door opens, you climb out
  for (let i = 0; i < 180 && !(await G(() => window.__game.player.vehicle === null && !window.__game.boarding && !window.__game.cab)); i++) await sleep(500);
  report.exited = await G(() => window.__game.player.vehicle === null);

  // phone layout
  const m = await browser.newPage();
  m.on('pageerror', (e) => log.push('mobile pageerror: ' + e.message));
  await m.emulate({ viewport: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
  await m.goto('http://localhost:4317/', { waitUntil: 'load' });
  await m.waitForSelector('#play', { timeout: 180000 });
  await m.tap('#play'); await sleep(2500);
  await m.screenshot({ path: `${shotDir}/8_phone.png` });
  report.phoneTouchUI = await m.evaluate(() => !document.getElementById('touch').classList.contains('hidden'));
} catch (e) {
  log.push('TEST FAILED: ' + e.stack);
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify(report, null, 1));
console.log('--- console errors/warnings (' + log.length + ')');
console.log(log.slice(0, 30).join('\n'));
