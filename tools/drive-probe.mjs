// Headless driving-feel probe: pure physics numbers for a few cars (no rendering needed).
// 0-100, coasting loss, cornering grip, handbrake drift, power oversteer, grass vs road, flyover climb.
// Usage: node tools/drive-probe.mjs <outDir>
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
}).listen(4394);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 600000, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 640, height: 360 });
  await page.goto('http://localhost:4394/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 120000 });
  await page.$eval('#play', (b) => b.click());
  await new Promise((r) => setTimeout(r, 1500));
  const r = await page.evaluate(() => {
    const g = window.__game, W = g.world, { Vehicle, forceVariant } = window.__dbg;
    cancelAnimationFrame(g.raf); g.raf = 0;
    const save = W.resolveCircle; W.resolveCircle = () => ({ hit: false, nx: 0, nz: 0 });
    const saveH = W.heightAt; const realS = W.surfaceAt; const saveS = () => 'road'; W.surfaceAt = saveS;
    const dt = 1 / 60, out = {};
    const cars = [['car', 0, 'rangerover'], ['car', 2, 'gclass?'], ['car', 3, 'sclass?'], ['sport', 2, 'sport2']];
    const reset = (v, kmh) => { v.x = 0; v.z = 0; v.h = 0; v.w = 0; v.vx = kmh / 3.6; v.vz = 0; v.speed = v.vx; v.y = 0.08; v.vy = 0; v.airborne = false; v.steerVis = 0; v.accLong = 0; v.slip = 0; };
    const beta = (v) => { const fx = Math.cos(v.h), fz = Math.sin(v.h); const vF = v.vx * fx + v.vz * fz, vL = -v.vx * fz + v.vz * fx; return Math.abs(Math.atan2(vL, Math.max(Math.abs(vF), 0.5))) * 57.3; };
    const spd = (v) => Math.hypot(v.vx, v.vz) * 3.6;
    for (const [t, i, label] of cars) {
      forceVariant(i);
      const v = new Vehicle(t);
      v.driver = 'player';
      const o = { model: v.model };
      // 0-100
      reset(v, 0); let tt = 0, t100 = null;
      while (tt < 15) { v.drive(dt, 1, 0, 0, false, W); tt += dt; if (t100 === null && v.speed >= 27.78) t100 = tt; }
      o.t100 = t100 && +t100.toFixed(2);
      // coast 100 -> 5 s
      reset(v, 100); for (let k = 0; k < 300; k++) v.drive(dt, 0, 0, 0, false, W); o.coast5s = Math.round(spd(v));
      // full steer at 80 for 2 s
      reset(v, 80); let maxLat = 0, maxB = 0, slipMax = 0;
      for (let k = 0; k < 120; k++) { v.drive(dt, 0.3, 0, 1, false, W); maxLat = Math.max(maxLat, Math.abs(v.accLat)); maxB = Math.max(maxB, beta(v)); slipMax = Math.max(slipMax, v.slip); }
      o.corner80 = { latG: +(maxLat / 9.8).toFixed(2), bodyAngle: +maxB.toFixed(1), slip: +slipMax.toFixed(2), endKmh: Math.round(spd(v)) };
      // handbrake turn at 80: steer + handbrake 0.7 s, then throttle + countersteer-ish (steer 0) 2 s
      reset(v, 80); maxB = 0; let driftT = 0; slipMax = 0;
      for (let k = 0; k < 42; k++) { v.drive(dt, 0, 0, 1, true, W); maxB = Math.max(maxB, beta(v)); slipMax = Math.max(slipMax, v.slip); }
      for (let k = 0; k < 150; k++) { const b = beta(v); v.drive(dt, 0.8, 0, -0.35, false, W); if (b > 15) driftT += dt; maxB = Math.max(maxB, b); slipMax = Math.max(slipMax, v.slip); }
      o.handbrake = { maxAngle: +maxB.toFixed(1), driftSecOver15: +driftT.toFixed(2), slip: +slipMax.toFixed(2), endKmh: Math.round(spd(v)) };
      // held drift like a player: flick (steer + handbrake 0.3 s) at 70, then throttle with opposite lock for 3 s
      const betaS = (v) => { const fx = Math.cos(v.h), fz = Math.sin(v.h); const vF = v.vx * fx + v.vz * fz, vL = -v.vx * fz + v.vz * fx; return Math.atan2(vL, Math.max(Math.abs(vF), 0.5)); };
      reset(v, 70); let held = 0, peak = 0, spun = false;
      for (let k = 0; k < 18; k++) v.drive(dt, 0, 0, 1, true, W);
      const trace = [];
      for (let k = 0; k < 180; k++) { const bs = betaS(v); if (k % 15 === 0) trace.push(Math.round(bs * 57.3) + '/' + Math.round(spd(v)) + '/' + v.driftT.toFixed(1)); v.drive(dt, 0.75, 0, Math.max(-1, Math.min(1, bs * 0.5)), false, W); const deg = Math.abs(bs) * 57.3; peak = Math.max(peak, deg); if (deg > 15 && deg < 60) held += dt; if (deg > 100) spun = true; }
      o.heldDrift = { secIn15to60: +held.toFixed(2), peak: +peak.toFixed(1), spun, endKmh: Math.round(spd(v)), trace: trace.join(' ') };
      // power oversteer: 50 km/h full steer + full throttle 2 s
      reset(v, 50); maxB = 0;
      for (let k = 0; k < 120; k++) { v.drive(dt, 1, 0, 1, false, W); maxB = Math.max(maxB, beta(v)); }
      o.powerSlide = { maxAngle: +maxB.toFixed(1), slip: +v.slip.toFixed(2) };
      // grass: if the world knows surfaces, force grass
      if (W.surfaceAt) {
        W.surfaceAt = () => 'grass';
        reset(v, 0); tt = 0; t100 = null;
        while (tt < 15) { v.drive(dt, 1, 0, 0, false, W); tt += dt; if (t100 === null && v.speed >= 27.78) t100 = tt; }
        reset(v, 80); for (let k = 0; k < 180; k++) v.drive(dt, 0, 0, 0, false, W);
        o.grass = { t100: t100 && +t100.toFixed(2), coast3sFrom80: Math.round(spd(v)) };
        W.surfaceAt = saveS;
      }
      // climb: fake 6% ramp
      W.heightAt = (x) => 0.08 + Math.max(0, x) * 0.06;
      reset(v, 60); for (let k = 0; k < 180; k++) v.drive(dt, 0, 0, 0, false, W);
      o.coastUp6pct3s = Math.round(spd(v));
      W.heightAt = (x) => 0.08 + Math.max(0, 200 - x) * 0.06;
      reset(v, 60); v.y = 12.08; for (let k = 0; k < 180; k++) v.drive(dt, 0, 0, 0, false, W);
      o.coastDown6pct3s = Math.round(spd(v));
      W.heightAt = saveH;
      out[label] = o;
    }
    W.resolveCircle = save; W.surfaceAt = realS;
    return out;
  });
  console.log(JSON.stringify(r, null, 1));
  if (errs.length) console.log('ERRORS', errs.slice(0, 10));
} finally { await browser.close(); server.close(); }
