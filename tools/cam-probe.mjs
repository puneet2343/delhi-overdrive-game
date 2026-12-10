// Camera + movement feel test on the real GPU (hidden Chrome), real keys / mouse: walk, sprint, 180 turn, stop, aim,
// fire, drive (accelerate, brake, turn, handbrake). Logs camera distance, FOV, player speed / turn every phase and
// saves a picture of each. Usage: node tools/cam-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'camshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4331);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rows = [];
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4331/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play'); await sleep(3500);
  await page.evaluate(() => {
    const g = window.__game; g.introT = -1; g.police.addStar = () => {}; g.crime = () => {};
    // open ground: the middle of the road next to the nearest parked car, traffic cleared, facing along the road
    const pl = g.player;
    const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead && v.realModel);
    cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z));
    const car = window.__car = cars[0];
    for (const o of [...g.traffic.vehicles]) if (o !== car && o.type !== 'heli' && Math.hypot(o.x - car.x, o.z - car.z) < 250) g.traffic.remove(o);
    g.traffic.vehicles = g.traffic.vehicles.filter((o) => !o.dead); g.traffic.target = 0;
    for (const p of g.peds) p.x += 5000;
    let best = null;
    for (const side of [1, -1]) for (const dir of [0, Math.PI]) {
      const sx = car.x - Math.sin(car.h) * 3.5 * side, sz = car.z + Math.cos(car.h) * 3.5 * side, h = car.h + dir;
      let free = 0; for (let t = 0; t < 70; t += 1) { const q = { x: sx + Math.cos(h) * t, z: sz + Math.sin(h) * t }; if (g.world.resolveCircle(q, 0.5, 0).hit) break; free = t; }
      if (!best || free > best.free) best = { sx, sz, h, free };
    }
    pl.x = best.sx; pl.z = best.sz; pl.h = best.h; g.pvx = g.pvz = 0;
    g.camYaw = pl.h; window.__free = best.free;
    window.__cam = () => {
      const pl = g.player, v = pl.vehicle, c = g.camera.position, o = v ?? pl;
      const dx = c.x - o.x, dz = c.z - o.z;
      const mv = Math.atan2(g.pvz ?? 0, g.pvx ?? 0);
      return { dist: +Math.hypot(dx, dz).toFixed(2), camH: +(c.y - (o.y ?? 0)).toFixed(2), fov: +g.camera.fov.toFixed(1),
        side: +((-dx * Math.sin(g.camYaw) + dz * Math.cos(g.camYaw)) * -1).toFixed(2),
        kmh: Math.round((v ? Math.hypot(v.vx, v.vz) : pl.speed) * 3.6), yawBehind: Math.round((((g.camYaw - (v ? v.h : pl.h)) * 57.3 + 540) % 360) - 180),
        aim: +g.aimBlend.toFixed(2), run: +g.runBlend.toFixed(2), slideDeg: v ? 0 : pl.speed > 0.5 ? Math.round(Math.abs(((((mv - pl.h) * 57.3 + 540) % 360) + 360) % 360 - 180)) : 0, acc: v ? +v.accLong.toFixed(1) : 0, rev: +(g.revBlend ?? 0).toFixed(2),
        camVsCarDeg: v ? Math.round(Math.abs(((((Math.atan2(-dz, -dx) - v.h) * 57.3 + 540) % 360) + 360) % 360 - 180)) : 0 };
    };
    // time series sampler
    window.__ts = []; const tick = () => { window.__ts.push([performance.now(), window.__cam()]); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
  });
  const mark = async (name, shot = true) => { const c = await page.evaluate(() => window.__cam()); rows.push([name, c]); if (shot) await page.screenshot({ path: `${shotDir}/${name}.png` }); };
  const series = async (fn) => page.evaluate(fn);
  await mark('f0_idle');
  // walk / jog 2 s
  const t0 = await page.evaluate(() => performance.now());
  await page.keyboard.down('KeyW'); await sleep(2000); await mark('f1_jog');
  // sprint 2.5 s
  await page.keyboard.down('ShiftLeft'); await sleep(2500); await mark('f2_sprint');
  // 180 turn while sprinting: hold S instead of W
  await page.keyboard.up('KeyW'); await page.keyboard.down('KeyS'); await sleep(350); await mark('f3_turning');
  await sleep(900); await mark('f4_after_turn');
  await page.keyboard.up('KeyS'); await page.keyboard.up('ShiftLeft');
  const stopT = await page.evaluate(() => performance.now()); await sleep(900); await mark('f5_stopped');
  const footTs = await series(() => window.__ts.splice(0));
  // aim with pistol, then fire
  await page.keyboard.press('Digit1'); await sleep(600);
  await page.mouse.move(640, 360); await page.mouse.down({ button: 'right' }); await sleep(120); await mark('f6_aim_120ms', false); await sleep(500); await mark('f7_aim');
  await page.mouse.down({ button: 'left' }); await sleep(90); await page.mouse.up({ button: 'left' }); await sleep(30); await mark('f8_fire');
  await page.mouse.up({ button: 'right' }); await sleep(1500); await mark('f9_aim_released', false);
  await page.keyboard.press('Digit0');
  // driving
  await page.evaluate(() => { const g = window.__game, v = window.__car; g.enterVehicle(v); window.__ts.length = 0; });
  await sleep(1500); await mark('d0_in_car');
  await page.keyboard.down('KeyW'); await sleep(1200); await mark('d1_launch'); await sleep(2300); await mark('d2_fast');
  await page.keyboard.down('KeyA'); await sleep(900); await mark('d3_turn'); await page.keyboard.up('KeyA'); await sleep(800);
  await page.keyboard.up('KeyW'); await page.keyboard.down('KeyS'); await sleep(700); await mark('d4_brake'); await page.keyboard.up('KeyS');
  await page.keyboard.down('KeyW'); await sleep(1500); await page.keyboard.down('KeyD'); await page.keyboard.down('Space'); await sleep(400); await page.keyboard.up('Space'); await sleep(500); await mark('d5_drift'); await page.keyboard.up('KeyD'); await page.keyboard.up('KeyW');
  await sleep(1500); await mark('d6_coast');
  // reversing: stop, back up 3 s (camera should rise + pull back, stay behind the car), then hold V to look back
  await page.keyboard.down('KeyS'); await sleep(4000); await mark('r1_reversing');
  await page.keyboard.down('KeyV'); await sleep(300); await mark('r2_lookback'); await page.keyboard.up('KeyV');
  await page.keyboard.up('KeyS'); await sleep(1500); await mark('r3_after');
  // derived numbers from the on-foot series
  const T = (pred) => { const h = footTs.find(([t, c]) => t > t0 && pred(c)); return h ? Math.round(h[0] - t0) : -1; };
  const stopHit = footTs.find(([t, c]) => t > stopT && c.kmh < 1);
  console.log(JSON.stringify({
    freeRunM: await page.evaluate(() => window.__free), msToJog90pct: T((c) => c.kmh >= 0.9 * 3.6 * 3.6), msToSprint90pct: T((c) => c.kmh >= 0.9 * 5.8 * 3.6), maxSlideDeg: Math.max(...footTs.map(([, c]) => c.slideDeg)),
    stopMs: stopHit ? Math.round(stopHit[0] - stopT) : -1,
    rows: rows.map(([n, c]) => n.padEnd(16) + JSON.stringify(c)), errors: errs.slice(0, 5) }, null, 1));
} finally { await browser.close(); server.close(); }
