// Play-test like a player, hidden, on this PC's own graphics chip: real key presses into the running game.
// Start view, walk to the parked cars, get in, drive along Raisina Road, crash, get out, fly the helicopter.
// Saves a picture after every step plus a report (frame rate, errors, positions).
// Usage: node tools/tour.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'tour'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; fs.readFile(path.resolve(outDir, '.' + p), (e, d) => { if (e) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }).end(d); }); }).listen(4323);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [], report = [];
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/GL Driver|GPU stall/.test(m.text())) log.push(m.type() + ': ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => log.push('pageerror: ' + e.message));
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4323/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  const state = () => page.evaluate(() => {
    const g = window.__game, pl = g.player, v = pl.vehicle;
    return { x: Math.round(pl.x), z: Math.round(pl.z), inCar: v ? v.name : null, kmh: v ? Math.round(Math.abs(v.speed) * 3.6) : 0, y: v ? +v.y.toFixed(1) : 0, hp: v ? Math.round(v.hp) : null, hint: document.getElementById('hint')?.textContent?.slice(0, 80) ?? '' };
  });
  const fpsFor = (ms) => page.evaluate((ms) => new Promise((res) => { let n = 0, worst = 0, last = performance.now(); const t0 = last; const tick = () => { const t = performance.now(); worst = Math.max(worst, t - last); last = t; n++; if (t - t0 < ms) requestAnimationFrame(tick); else res({ fps: +(n * 1000 / (t - t0)).toFixed(0), worstMs: Math.round(worst) }); }; requestAnimationFrame(tick); }), ms);
  const step = async (name, fn, ms = 0) => {
    try { await fn?.(); } catch (e) { log.push(name + ' failed: ' + e.message); }
    const f = ms ? await fpsFor(ms) : null;
    await page.screenshot({ path: path.join(shotDir, name + '.png') });
    report.push({ name, ...(await state()), ...(f ?? {}) });
  };
  const hold = async (keys, ms) => { for (const k of keys) await page.keyboard.down(k); const f = await fpsFor(ms); for (const k of keys) await page.keyboard.up(k); return f; };
  const tap = async (k) => { await page.keyboard.press(k); await sleep(250); };

  await step('01_menu', null, 1500);
  await page.click('#play');
  await sleep(1500);
  await step('02_start_view', null, 3000);
  // walk to the nearest parked car and get in
  await page.evaluate(() => {
    const g = window.__game, pl = g.player;
    const near = g.traffic.vehicles.filter((v) => v.type !== 'heli').sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
    window.__target = near;
    // face it
    pl.h = Math.atan2(near.z - pl.z, near.x - pl.x) + Math.PI / 2;
  });
  await step('03_walk', async () => { await hold(['KeyW'], 1500); });
  await page.evaluate(() => { const g = window.__game, t = window.__target, pl = g.player; pl.x = t.x - Math.sin(t.h) * 2.2; pl.z = t.z + Math.cos(t.h) * 2.2; });
  await step('04_enter', async () => { await tap('KeyE'); await sleep(1500); }, 1000);
  // pull out to the right into the road, straighten, then drive along Raisina Road
  await step('05_pull_out', async () => { await hold(['KeyW', 'KeyD'], 1600); await hold(['KeyW', 'KeyA'], 900); });
  await step('06_drive', async () => report.push({ name: 'drive-fps', ...(await hold(['KeyW'], 6000)) }));
  await step('07_brake', async () => { await hold(['KeyS'], 2000); });
  await step('08_lights', async () => { await tap('KeyL'); await tap('KeyN'); await sleep(800); }, 1500);
  await step('09_day', async () => { await tap('KeyN'); await tap('KeyO'); await sleep(1200); });
  await step('10_doors_shut', async () => { await tap('KeyO'); await sleep(1500); });
  await step('11_reverse', async () => { await hold(['KeyS'], 2500); });
  // crash: full speed into the nearest wall / building ahead
  await step('11b_crash', async () => {
    await page.evaluate(() => {
      const g = window.__game, v = g.player.vehicle, w = g.world;
      // turn to face the nearest solid within 60 m
      let best = null;
      for (let a = 0; a < 64; a++) { const h = (a / 64) * Math.PI * 2; for (let d = 8; d < 60; d += 2) { if (w.solidAt(v.x + Math.cos(h) * d, v.z + Math.sin(h) * d, 0.5)) { if (!best || d < best.d) best = { h, d }; break; } } }
      if (best) { v.h = best.h; v.vx = v.vz = 0; window.__crashD = best.d; }
      window.__hp0 = v.hp;
    });
    await hold(['KeyW'], 4500);
    report.push({ name: 'crash', ...(await page.evaluate(() => { const v = window.__game.player.vehicle; return { wallAt: window.__crashD, hpBefore: Math.round(window.__hp0), hpAfter: Math.round(v.hp), dents: v.zone, lampsLeft: v.lampList?.filter((l) => !l.broken).length, doors: v.doors.map((d) => d.key + (d.gone ? ':gone' : d.loose ? ':loose' : '')) }; })) });
  });
  await step('12_exit', async () => { await hold(['Space'], 1500); await tap('KeyE'); await sleep(1500); }, 1000);
  // helicopter: walk-teleport next to it, enter, take off
  await page.evaluate(() => { const g = window.__game, h = g.traffic.vehicles.find((v) => v.type === 'heli'), pl = g.player; pl.x = h.x + 4; pl.z = h.z + 4; });
  await step('13_heli_enter', async () => { await sleep(500); await tap('KeyE'); await sleep(1500); });
  await step('14_heli_spool', async () => { await hold(['Space'], 6000); });
  await step('15_heli_climb', async () => { await hold(['Space'], 4000); });
  await step('16_heli_forward', async () => report.push({ name: 'heli-fps', ...(await hold(['KeyW'], 5000)) }));
  await step('17_heli_turn', async () => { await hold(['KeyD', 'KeyW'], 3000); });
  await step('18_heli_descend', async () => { await hold(['ShiftLeft'], 5000); });
} finally {
  console.log(JSON.stringify({ report, errors: log.slice(0, 30) }, null, 1));
  await browser.close(); server.close();
}
