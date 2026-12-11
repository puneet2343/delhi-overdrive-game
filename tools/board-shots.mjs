// Real-time get-in / get-out test (walk to the door, open, jack the driver, sit, shut; then get out).
// Usage: node tools/board-shots.mjs <outDir> <shotDir>
// (based on the driving test) in hidden Chrome/Edge on the real GPU, with real key presses:
// get in a car, accelerate, handbrake drift, hold it, then a top view of the tyre marks. Screenshots + numbers.
// Usage: node tools/drive-shots.mjs <outDir> <shotDir>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'shots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(4326);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 600000,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4326/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play');
  await sleep(4000);
  const want = process.argv[4];   // optional: car variant index to test (a parked one is put beside the player)
  const info = await page.evaluate((want) => {
    const g = window.__game, pl = g.player; g.introT = -1;
    if (want !== undefined && want !== null) {
      const { Vehicle, forceVariant } = window.__dbg;
      forceVariant(+want); const nv = new Vehicle('car');
      // on the road, 7 m behind the parked start car, same heading
      const ref = g.traffic.vehicles.filter((q) => q.type !== 'heli' && !q.dead).sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
      const h = ref.h, fx = Math.cos(h), fz = Math.sin(h);
      nv.x = ref.x - fx * 7; nv.z = ref.z - fz * 7; nv.h = h; nv.y = ref.y; nv.driver = null;
      for (const o of [...g.traffic.vehicles]) if (o !== nv && o !== ref && !o.keep && Math.hypot(o.x - nv.x, o.z - nv.z) < 14) g.traffic.remove(o);
      g.traffic.vehicles = g.traffic.vehicles.filter((q) => !q.dead);
      g.traffic.vehicles.push(nv); g.scene.add(nv.group); window.__test = nv;
    }
    const cars = window.__test ? [window.__test] : g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead && v.hasDoors);
    cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z));
    const v = cars[0];
    // stand on the far (passenger) side, 3.5 m out
    const c = Math.cos(v.h), sn = Math.sin(v.h), lz = -3.2, lx = 0.5;
    pl.x = v.x + lx * c - lz * sn; pl.z = v.z + lx * sn + lz * c;
    g.camYaw = v.h + Math.PI * 0.75;
    window.__doors = () => { const V = new window.__THREE.Vector3(); return g.traffic.vehicles.filter((q) => q.doors.length && Math.hypot(q.x - pl.x, q.z - pl.z) < 60).slice(0, 8).map((q) => { q.group.updateMatrixWorld(true); const c2 = Math.cos(q.h), s2 = Math.sin(q.h); const sp = q.driverSeat(); return q.model + ' seat(' + sp.x.toFixed(2) + ',' + sp.z.toFixed(2) + ') ' + q.doors.map((d) => { d.p.getWorldPosition(V); const dx = V.x - q.x, dz = V.z - q.z; return d.key + '(' + (dx * c2 + dz * s2).toFixed(2) + ',' + (-dx * s2 + dz * c2).toFixed(2) + ')'; }).join(' '); }); };
    window.__st = () => { const b = g.boarding; return { phase: b ? b.phase : (g.player.vehicle ? 'driving' : 'foot'), pl: [g.player.x.toFixed(1), g.player.z.toFixed(1), g.player.y.toFixed(2)], door: v.doors.map((d) => d.key + d.ang.toFixed(1)).join(' '), driver: v.driver }; };
    return { model: v.model, driver: v.driver };
  }, want ?? null);
  const log = [['car', info], ['doors', await page.evaluate(() => window.__doors())]];
  const shot = async (n) => { await page.screenshot({ path: path.join(shotDir, n + '.png') }); log.push([n, await page.evaluate(() => window.__st())]); };
  await sleep(500);
  await page.keyboard.press('KeyE');
  for (let i = 0; i < 10; i++) { await sleep(280); await shot('b' + String(i).padStart(2, '0')); }
  await sleep(800);
  await page.keyboard.press('KeyE');
  for (let i = 10; i < 16; i++) { await sleep(250); await shot('b' + String(i).padStart(2, '0')); }
  for (const [n, d] of log) console.log(n, JSON.stringify(d));
  if (errs.length) console.log('ERRORS', errs.slice(0, 8));
} finally { await browser.close(); server.close(); }
