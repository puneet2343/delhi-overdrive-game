// Keyboard-driver handling probe: pure physics (no rendering), digital inputs like a player on W/A/S/D.
// Measures: does the car slide / enter drift mode without the handbrake, how fast it recovers, junction turns,
// lane changes, high-speed taps, braking distance, and that the handbrake still swings the tail.
// Usage: node tools/handling-probe.mjs <outDir>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(4336);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 600000, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 640, height: 360 });
  await page.goto('http://localhost:4336/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.$eval('#play', (b) => b.click());
  await new Promise((r) => setTimeout(r, 1500));
  const r = await page.evaluate(() => {
    const g = window.__game, W = g.world, { Vehicle, forceVariant } = window.__dbg;
    cancelAnimationFrame(g.raf); g.raf = 0;
    const saveR = W.resolveCircle, saveB = W.boxContacts, saveS = W.surfaceAt, saveH = W.heightAt, saveBW = W.bridgeWall;
    W.resolveCircle = () => ({ hit: false, nx: 0, nz: 0 }); W.boxContacts = () => []; W.surfaceAt = () => 'road';
    W.heightAt = () => 0.08; W.bridgeWall = () => null;
    const dt = 1 / 60, out = {};
    const cars = [['car', 1, 'rolls'], ['car', 0, 'rangerover'], ['car', 3, 'car3'], ['sport', 0, 'lambo'], ['sport', 1, 'sport1'], ['police', 0, 'police'], ['bike', 0, 'bike']];
    const reset = (v, kmh) => { v.x = 0; v.z = 0; v.h = 0; v.w = 0; v.vx = kmh / 3.6; v.vz = 0; v.speed = v.vx; v.y = 0.08; v.vy = 0; v.airborne = false; v.flipped = false; v.steerVis = 0; v.accLong = 0; v.accLat = 0; v.slip = 0; v.driftT = 0; v.roll = v.pitch = 0; };
    const betaDeg = (v) => { const fx = Math.cos(v.h), fz = Math.sin(v.h); const vF = v.vx * fx + v.vz * fz, vL = -v.vx * fz + v.vz * fx; return Math.atan2(vL, Math.max(Math.abs(vF), 0.5)) * 57.3; };
    const kmh = (v) => Math.hypot(v.vx, v.vz) * 3.6;
    for (const [t, i, label] of cars) {
      forceVariant(i);
      const v = new Vehicle(t);
      v.driver = 'player';
      const o = { model: v.model };
      const run = (secs, thr, brk, st, hb, track) => { for (let k = 0; k < Math.round(secs * 60); k++) { v.drive(dt, thr, brk, st, hb, W); track && track(); } };
      let maxB = 0, drift = 0;
      const tr = () => { maxB = Math.max(maxB, Math.abs(betaDeg(v))); if (v.driftT > 0) drift += dt; };
      // 1. junction turn: 40 km/h, full throttle + full steer (A) until the car has turned 90 degrees
      reset(v, 40); maxB = 0; drift = 0; let tt = 0;
      while (Math.abs(v.h) < Math.PI / 2 && tt < 6) { v.drive(dt, 1, 0, -1, false, W); tr(); tt += dt; }
      o.turn90at40 = { secs: +tt.toFixed(2), maxSlideDeg: +maxB.toFixed(1), driftModeSecs: +drift.toFixed(2), endKmh: Math.round(kmh(v)), radiusM: +(Math.hypot(v.x, v.z) / Math.SQRT2).toFixed(1) };
      // then let go of A (still on the gas): how long until the slide is gone (< 3 deg) and no wobble
      maxB = 0; let rec = -1; tt = 0;
      for (let k = 0; k < 240; k++) { v.drive(dt, 1, 0, 0, false, W); tt += dt; const b = Math.abs(betaDeg(v)); if (rec < 0 && b < 3) rec = tt; }
      o.turn90at40.recoverSecs = +rec.toFixed(2);
      // 2. keyboard donut test: 25 km/h, full throttle + full steer for 4 s (does it spin out?)
      reset(v, 25); maxB = 0; drift = 0;
      run(4, 1, 0, 1, false, tr);
      o.fullLock4s = { maxSlideDeg: +maxB.toFixed(1), driftModeSecs: +drift.toFixed(2), endKmh: Math.round(kmh(v)) };
      // 3. lane change at 80: D 0.35 s, A 0.35 s, centre 2 s
      reset(v, 80); maxB = 0; drift = 0;
      run(0.35, 1, 0, 1, false, tr); run(0.35, 1, 0, -1, false, tr);
      let settle = -1; tt = 0;
      for (let k = 0; k < 120; k++) { v.drive(dt, 1, 0, 0, false, W); tr(); tt += dt; if (settle < 0 && Math.abs(betaDeg(v)) < 1.5 && Math.abs(v.w) < 0.05) settle = tt; }
      o.laneChange80 = { maxSlideDeg: +maxB.toFixed(1), driftModeSecs: +drift.toFixed(2), settleSecs: +settle.toFixed(2), sideStepM: +Math.abs(v.z).toFixed(1), headingDeg: +(v.h * 57.3).toFixed(1) };
      // 4. 130 km/h, tap D 0.25 s: how much it turns (twitchy or not)
      reset(v, 130); maxB = 0;
      run(0.25, 1, 0, 1, false, tr); run(1.5, 1, 0, 0, false, tr);
      o.tap130 = { headingDeg: +(v.h * 57.3).toFixed(1), maxSlideDeg: +maxB.toFixed(1) };
      // 5. sweeping corner at 90 km/h, held D 2 s
      reset(v, 90); maxB = 0; drift = 0;
      run(2, 1, 0, 1, false, tr);
      o.sweep90 = { latG: +(Math.abs(v.accLat) / 9.8).toFixed(2), maxSlideDeg: +maxB.toFixed(1), driftModeSecs: +drift.toFixed(2), endKmh: Math.round(kmh(v)) };
      // 6. braking 100 -> 0 (S)
      reset(v, 100); let dist = 0; tt = 0;
      while (v.speed > 0.3 && tt < 10) { const x0 = v.x; v.drive(dt, 0, 1, 0, false, W); dist += v.x - x0; tt += dt; }
      o.brake100M = +dist.toFixed(1);
      // 7. reverse: S from standstill 3 s
      reset(v, 0); run(3, 0, 1, 0, false); o.reverse3sKmh = Math.round(v.speed * 3.6);
      // 8. handbrake turn at 60: Space + A 0.6 s, then let go of everything 2 s
      reset(v, 60); maxB = 0;
      run(0.6, 0, 0, -1, true, tr); const rot = Math.abs(v.h * 57.3);
      let rec2 = -1; tt = 0;
      for (let k = 0; k < 180; k++) { v.drive(dt, 0.6, 0, 0, false, W); tt += dt; if (rec2 < 0 && Math.abs(betaDeg(v)) < 3) rec2 = tt; }
      o.handbrake60 = { rotatedDeg: +rot.toFixed(0), maxSlideDeg: +maxB.toFixed(1), recoverSecs: +rec2.toFixed(2) };
      out[label] = o;
    }
    W.resolveCircle = saveR; W.boxContacts = saveB; W.surfaceAt = saveS; W.heightAt = saveH; W.bridgeWall = saveBW;
    return out;
  });
  for (const [k, o] of Object.entries(r)) console.log(k.padEnd(11), JSON.stringify(o));
  if (errs.length) console.log('ERRORS', errs.slice(0, 10));
} finally { await browser.close(); server.close(); }
