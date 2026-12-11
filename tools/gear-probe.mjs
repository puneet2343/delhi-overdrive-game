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
}).listen(4362);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 600000, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 640, height: 360 });
  await page.goto('http://localhost:4362/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.$eval('#play', (b) => b.click());
  // gearbox + straight-line numbers for every car: 0-100, 0-60, gear changes, top speed, 100-0 braking distance
  const r = await page.evaluate(() => {
    const g = window.__game, W = g.world, { Vehicle, forceVariant } = window.__dbg;
    cancelAnimationFrame(g.raf); g.raf = 0;
    W.resolveCircle = () => ({ hit: false, nx: 0, nz: 0 }); W.surfaceAt = () => 'road';
    const dt = 1 / 60, out = {};
    const list = []; for (let i = 0; i < 12; i++) list.push(['car', i]); for (let i = 0; i < 3; i++) list.push(['sport', i]); list.push(['bike', 0]); list.push(['bus', 0]); list.push(['auto', 0]);
    for (const [t, i] of list) {
      forceVariant(i); const v = new Vehicle(t); v.driver = 'player';
      const reset = (kmh) => { v.x = 0; v.z = 0; v.h = 0; v.w = 0; v.vx = kmh / 3.6; v.vz = 0; v.speed = v.vx; v.y = 0.08; v.vy = 0; v.airborne = false; v.steerVis = 0; v.accLong = 0; v.gear = 1; v.engRpm = 0.13; v.shiftT = 0; };
      reset(0); let tt = 0, t60 = null, t100 = null; const shifts = []; let lastG = 1, rpmMax = 0, rpmDip = [];
      while (tt < 40) { const r0 = v.engRpm; v.drive(dt, 1, 0, 0, false, W); tt += dt; rpmMax = Math.max(rpmMax, v.engRpm);
        if (v.gear !== lastG) { shifts.push(`${lastG}>${v.gear}@${Math.round(v.speed * 3.6)}`); rpmDip.push(+(r0).toFixed(2)); lastG = v.gear; }
        if (t60 === null && v.speed >= 16.67) t60 = tt; if (t100 === null && v.speed >= 27.78) t100 = tt; }
      const top = Math.round(v.speed * 3.6);
      reset(100); let d = 0; for (let k = 0; k < 900 && v.speed > 0.2; k++) { v.drive(dt, 0, 1, 0, false, W); d += v.speed * dt; }
      reset(0); for (let k = 0; k < 300; k++) v.drive(dt, 1, 0, 0, false, W); const cruise = v.gear;
      out[v.model + (t === 'sport' ? '(s)' : '')] = { t60: t60 && +t60.toFixed(1), t100: t100 && +t100.toFixed(1), top, gears: v.gearCount, shifts: shifts.join(' '), rpmAtShift: rpmDip.join(','), brake100m: +d.toFixed(1), gearAt5s: cruise };
    }
    return out;
  });
  for (const [k, v] of Object.entries(r)) console.log(k.padEnd(14), JSON.stringify(v));
  console.log('errors', errs.length ? errs.slice(0, 5) : 'none');
} finally { await browser.close(); server.close(); }
