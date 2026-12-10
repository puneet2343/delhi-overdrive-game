// Real-time driving test in hidden Chrome/Edge on the real GPU, with real key presses:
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
}).listen(4323);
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
  await page.goto('http://localhost:4323/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play');
  await sleep(4000);
  const info = await page.evaluate(() => {
    const g = window.__game, pl = g.player;
    g.introT = -1;
    // nearest car to the player, put it on the road facing along it, and get in
    const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead);
    cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z));
    const v = cars[0];
    // clear the road ahead (parked cars would be pushed, not driven through)
    for (const o of [...g.traffic.vehicles]) if (o !== v && o.type !== 'heli' && Math.hypot(o.x - v.x, o.z - v.z) < 160) g.traffic.remove(o);
    g.traffic.vehicles = g.traffic.vehicles.filter((o) => !o.dead);
    g.traffic.target = 0;
    g.enterVehicle(v);
    const gpu = (() => { const gl = g.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; })();
    window.__drv = () => { const v = g.player.vehicle; if (!v) return null; const fx = Math.cos(v.h), fz = Math.sin(v.h); const vF = v.vx * fx + v.vz * fz, vL = -v.vx * fz + v.vz * fx;
      return { kmh: Math.round(Math.hypot(v.vx, v.vz) * 3.6), angle: Math.round(Math.atan2(vL, Math.max(Math.abs(vF), 0.5)) * 57.3), drift: +v.driftT.toFixed(2), slip: +v.slip.toFixed(2), surface: v.surface, y: +v.y.toFixed(2), marks: g.skids.used, fps: g.fps }; };
    return { model: v.model, gpu, start: [Math.round(v.x), Math.round(v.z)] };
  });
  log.push(['car', info]);
  await sleep(1500);
  const shot = async (n) => { await page.screenshot({ path: path.join(shotDir, n + '.png') }); log.push([n, await page.evaluate(() => window.__drv())]); };
  await shot('d0_in_car');
  // accelerate 3.5 s
  await page.keyboard.down('KeyW');
  await sleep(1800); await shot('d1_accel');
  await sleep(700); await shot('d2_speed');
  // handbrake flick left
  await page.keyboard.down('KeyD'); await page.keyboard.down('Space');
  await sleep(450); await shot('d3_flick');
  await page.keyboard.up('Space'); await page.keyboard.up('KeyD');
  // hold the drift: throttle, tap opposite lock
  for (let i = 0; i < 5; i++) {
    await page.keyboard.down('KeyA'); await sleep(120); await page.keyboard.up('KeyA');
    await sleep(230); await shot('d4_hold' + i);
  }
  await page.keyboard.up('KeyW');
  // hard brake
  await page.keyboard.down('KeyS'); await sleep(900); await shot('d5_brake'); await page.keyboard.up('KeyS');
  await sleep(800);
  // top view of the marks
  await page.evaluate(() => {
    const g = window.__game, v = g.player.vehicle; cancelAnimationFrame(g.raf); g.raf = 0;
    g.camera.position.set(v.x + 4, 38, v.z + 4); g.camera.lookAt(v.x, 0, v.z); g.camera.fov = 60; g.camera.updateProjectionMatrix();
    g.renderer.render(g.scene, g.camera);
  });
  await page.screenshot({ path: path.join(shotDir, 'd6_marks_top.png') });
  for (const [n, d] of log) console.log(n, JSON.stringify(d));
  if (errs.length) console.log('ERRORS', errs.slice(0, 8));
} finally { await browser.close(); server.close(); }
