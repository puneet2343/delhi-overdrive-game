// Headless vehicle test: showroom stills (every luxury model, lamps on, doors open), 0-100 km/h and braking times,
// crash damage, night lamps, helicopter take-off and flight.
// Usage: node tools/vehicle-shots.mjs <outDir> <screenshotDir> [only]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const [outDir = 'out', shotDir = 'shots', only = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404).end('nf'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data);
  });
}).listen(4319);

const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({
  executablePath: exe, headless: true, protocolTimeout: 900000,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
});
const log = [];
const report = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (n) => !only || only.split(',').some((o) => n.includes(o));
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) || m.text().startsWith('doors ')) log.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => log.push('pageerror: ' + e.message));
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4319/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.$eval('#play', (b) => b.click());
  await sleep(1500);
  await page.evaluate(() => {
    const g = window.__game;
    cancelAnimationFrame(g.raf); g.raf = 0;
    for (const el of document.querySelectorAll('body *')) if (el.tagName !== 'CANVAS' && !el.querySelector('canvas')) el.style.visibility = 'hidden';
    g.introT = -1;
    // helpers used below
    window.__shot = (cam, look, fov = 50) => {
      g.world.update(cam[0], cam[2]);
      g.camera.position.set(cam[0], cam[1], cam[2]);
      g.camera.fov = fov; g.camera.updateProjectionMatrix();
      g.camera.lookAt(look[0], look[1], look[2]);
      window.__dbg.Vehicle.cam.x = cam[0]; window.__dbg.Vehicle.cam.z = cam[2];
      g.renderer.render(g.scene, g.camera);
    };
    window.__steps = (n, dt = 1 / 30) => { for (let i = 0; i < n; i++) { g.step(dt); g.input.endFrame?.(); } };
  });
  const snap = async (name) => { await page.screenshot({ path: path.join(shotDir, name + '.png') }); };

  // ---------- showroom: every model in a row on the road near the start, lamps on, all doors open
  report.models = await page.evaluate(() => {
    const g = window.__game, { Vehicle, forceVariant } = window.__dbg;
    const pl = g.player;
    // clear the road around: remove traffic near the start (keep the helicopter)
    for (const v of [...g.traffic.vehicles]) if (!v.keep && v !== pl.vehicle) g.traffic.remove(v);
    g.traffic.vehicles = g.traffic.vehicles.filter((v) => !v.dead);
    g.traffic.target = 0;
    const list = [['car', 0], ['car', 1], ['car', 2], ['car', 3], ['car', 4], ['car', 5], ['car', 6], ['car', 7], ['car', 8], ['car', 9], ['car', 10], ['car', 11], ['sport', 0], ['sport', 1], ['sport', 2], ['police', 0]];
    const out = [];
    const h = g.start0.h, fx = Math.cos(h), fz = Math.sin(h);
    window.__show = [];
    list.forEach(([t, i], k) => {
      forceVariant(i);
      const v = new Vehicle(t);
      // in a row along the road, 9 m apart, beside the kerb
      v.x = g.start0.x + fx * (k - 7) * 9 - fz * 6; v.z = g.start0.z + fz * (k - 5) * 9 + fx * 6; v.h = h; v.y = 0.08;
      g.traffic.vehicles.push(v); g.scene.add(v.group);
      window.__show.push(v);
      out.push({ name: v.name, model: v.model, doors: v.doors.map((d) => d.key + ':' + d.kind), lamps: v.lampList?.length ?? 0, spec: { m: v.spec.mass, top: Math.round(v.spec.maxSpeed * 3.6), drv: v.spec.drv } });
    });
    return out;
  });
  // each model: front three-quarter with lamps on and doors open, and one from behind braking
  const n = report.models.length;
  for (let k = 0; k < n; k++) {
    const nm = 'm' + String(k).padStart(2, '0') + '_' + report.models[k].model;
    if (!want(nm)) continue;
    await page.evaluate((k) => {
      const g = window.__game, v = window.__show[k];
      v.headMode = 2; v.braking = true; v.indicator = 2; v.driver = null;
      v.setDoor('all', true);
      for (let i = 0; i < 60; i++) v.sync(i / 30 + 0.001);
      console.log('doors ' + v.model + ' ' + v.doors.map((d) => d.key + ':' + d.ang.toFixed(2)).join(' '));
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      window.__shot([v.x + fx * 6.2 - fz * 4.2, 1.7, v.z + fz * 6.2 + fx * 4.2], [v.x, 0.7, v.z], 50);
    }, k);
    await snap(nm + '_front');
    // doors open, seen from the side (hinges, shut lines, inner panels, what shows through the opening)
    await page.evaluate((k) => {
      const v = window.__show[k];
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      window.__shot([v.x + fx * 1.2 - fz * 5.2, 1.5, v.z + fz * 1.2 + fx * 5.2], [v.x, 0.8, v.z], 55);
    }, k);
    await snap(nm + '_side');
    await page.evaluate((k) => {
      const v = window.__show[k];
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      window.__shot([v.x - fx * 6.5 + fz * 3.5, 1.6, v.z - fz * 6.5 - fx * 3.5], [v.x, 0.7, v.z], 50);
    }, k);
    await snap(nm + '_rear');
    await page.evaluate((k) => {   // close the doors again, lamps off
      const v = window.__show[k];
      v.setDoor('all', false); v.headMode = 0; v.braking = false; v.indicator = 0;
      for (let i = 0; i < 60; i++) v.sync(3 + i / 30);
    }, k);
  }
  if (want('lineup')) {
    await page.evaluate(() => {
      const g = window.__game, h = g.start0.h, fx = Math.cos(h), fz = Math.sin(h);
      window.__shot([g.start0.x - fz * 26 + fx * 2, 9, g.start0.z + fx * 26 + fz * 2], [g.start0.x - fz * 6, 0.5, g.start0.z + fx * 6], 62);
    });
    await snap('lineup');
  }

  // ---------- performance: 0-100 km/h, top of 400 m, braking 100-0 for each model
  if (want('perf')) report.perf = await page.evaluate(() => {
    const g = window.__game, W = g.world, out = {};
    for (const v of window.__show) {
      const x0 = v.x, z0 = v.z, h0 = v.h;
      v.vx = v.vz = v.w = 0; v.speed = 0;
      let t = 0, t100 = null;
      const dt = 1 / 60;
      v.x = 0; v.z = 0; v.h = 0;   // a long empty stretch is not needed: collisions off by moving far from solids
      const save = W.resolveCircle; W.resolveCircle = () => ({ hit: false, nx: 0, nz: 0 });
      while (t < 25) { v.drive(dt, 1, 0, 0, false, W); t += dt; if (t100 === null && v.speed >= 27.78) t100 = t; }
      const vmax = v.speed;
      // braking from 100
      v.vx = 27.78; v.vz = 0; v.h = 0; v.w = 0; let tb = 0, dist = 0;
      while (v.speed > 0.3 && tb < 10) { const x = v.x; v.drive(dt, 0, 1, 0, false, W); dist += v.x - x; tb += dt; }
      W.resolveCircle = save;
      out[v.model] = { '0-100 s': t100 && +t100.toFixed(2), 'speed after 25 s km/h': Math.round(vmax * 3.6), 'brake 100-0 m': +dist.toFixed(1) };
      v.x = x0; v.z = z0; v.h = h0; v.vx = v.vz = v.w = 0; v.speed = 0; v.y = 0.08; v.airborne = false;
    }
    return out;
  });

  // ---------- suspension: hard braking (nose dive) and a corner (body roll) on the Range Rover; jump landing
  if (want('susp')) {
    report.susp = await page.evaluate(() => {
      const v = window.__show[0];
      v.accLong = -9; v.accLat = 0;
      for (let i = 0; i < 40; i++) v.sync(10 + i / 60);
      const dive = v.pitchVis;
      v.accLong = 0; v.accLat = 7;
      for (let i = 0; i < 60; i++) v.sync(11 + i / 60);
      const roll = v.rollVis;
      v.accLat = 0;
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      window.__shot([v.x - fz * 7, 1.2, v.z + fx * 7], [v.x, 0.8, v.z], 45);
      return { diveDeg: +(dive * 57.3).toFixed(2), rollDeg: +(roll * 57.3).toFixed(2) };
    });
    await snap('susp_roll');
  }

  // ---------- damage: hard front crash, side crash with a door open, then fire
  if (want('damage')) {
    report.damage = await page.evaluate(() => {
      const v = window.__show[3];
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      v.dent(v.x + fx * 2.4 + fz * 0.5, 0.7, v.z + fz * 2.4 - fx * 0.5, 0.22);
      v.dent(v.x + fx * 2.5, 0.6, v.z + fz * 2.5, 0.2);
      v.setDoor('FL', true); for (let i = 0; i < 30; i++) v.sync(20 + i / 30);
      v.dent(v.x + fz * 1.0 + fx * 0.6, 0.8, v.z - fx * 1.0 + fz * 0.6, 0.2);   // left side
      v.dent(v.x - fz * 1.0 - fx * 0.6, 0.8, v.z + fx * 1.0 - fz * 0.6, 0.24);  // right side twice
      v.dent(v.x - fz * 1.0 + fx * 0.4, 0.8, v.z + fx * 1.0 + fz * 0.4, 0.24);
      v.headMode = 1;
      const W = window.__game.world; const D = window.__dbg.Vehicle;
      for (let i = 0; i < 90; i++) { v.sync(21 + i / 30); D.updateDebris(1 / 30, W); }
      window.__shot([v.x + fx * 6 + fz * 4, 2.2, v.z + fz * 6 - fx * 4], [v.x, 0.6, v.z], 52);
      return { zone: v.zone, engine: +v.engineDmg.toFixed(2), lampsLeft: v.headlightsWork, doorsGone: v.doors.filter((d) => d.gone).map((d) => d.key), debris: D.debris.length };
    });
    await snap('damage_front');
  }

  // ---------- night: lamps of the lineup + the player's headlight beams
  if (want('night')) {
    await page.evaluate(() => {
      const g = window.__game;
      g.setNight(true);
      for (const v of window.__show) { v.headMode = 1; v.driver = 'ai'; v.rider.visible = false; }
      const v = window.__show[1];
      g.enterVehicle(v); g.player.vehicle = v; v.headMode = 2;
      for (let i = 0; i < 30; i++) { v.sync(30 + i / 30); }
      g.vehicleExtras?.(0.016);
      // look along the road ahead of the Rolls-Royce, from just behind it
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      window.__shot([v.x - fx * 8, 3, v.z - fz * 8], [v.x + fx * 25, 0.5, v.z + fz * 25], 60);
    });
    await snap('night_beams');
    await page.evaluate(() => {
      const g = window.__game, h = g.start0.h, fx = Math.cos(h), fz = Math.sin(h);
      window.__shot([g.start0.x - fz * 24 + fx * 30, 6, g.start0.z + fx * 24 + fz * 30], [g.start0.x - fz * 6, 0.6, g.start0.z + fx * 6], 60);
    });
    await snap('night_lineup');
    await page.evaluate(() => { const g = window.__game; g.exitVehicle(); g.setNight(false); });
  }

  // ---------- helicopter: on its pad, take off, climb, fly forward, turn
  if (want('heli')) {
    report.heli = await page.evaluate(() => {
      const g = window.__game, v = g.heli;
      if (!v) return 'no helicopter';
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      window.__shot([v.x + fx * 16 - fz * 10, 6, v.z + fz * 16 + fx * 10], [v.x, 2, v.z], 55);
      return { x: Math.round(v.x), z: Math.round(v.z), rotors: v.rotors.map((r) => r.axis + (r.tail ? ' tail' : ' main')), name: v.name };
    });
    await snap('heli_pad');
    report.heliFlight = await page.evaluate(() => {
      const g = window.__game, v = g.heli, pl = g.player;
      if (!v) return null;
      pl.x = v.x + 3; pl.z = v.z; g.enterVehicle(v);
      const out = [];
      const k = g.input.keys;
      g.step(1 / 30);
      for (let i = 0; i < 240; i++) g.step(1 / 30);   // 8 s spool-up on the pad
      out.push({ t: 'spooled', rpm: +v.rpm.toFixed(2), y: +v.y.toFixed(1) });
      k.add(' '); for (let i = 0; i < 180; i++) g.step(1 / 30); k.delete(' ');
      out.push({ t: 'climb 6 s', y: +v.y.toFixed(1), vy: +v.vy.toFixed(1) });
      for (let i = 0; i < 60; i++) g.step(1 / 30);
      out.push({ t: 'hold 2 s', y: +v.y.toFixed(1), vy: +v.vy.toFixed(2) });
      k.add('w'); for (let i = 0; i < 240; i++) g.step(1 / 30);
      out.push({ t: 'forward 8 s', kmh: Math.round(Math.hypot(v.vx, v.vz) * 3.6), y: +v.y.toFixed(1), pitchDeg: Math.round(v.att.p * 57.3) });
      k.add('d'); for (let i = 0; i < 90; i++) g.step(1 / 30); k.delete('d'); k.delete('w');
      out.push({ t: 'turn 3 s', kmh: Math.round(Math.hypot(v.vx, v.vz) * 3.6), y: +v.y.toFixed(1), rollDeg: Math.round(v.att.r * 57.3), hp: Math.round(v.hp) });
      g.updateCamera?.(1 / 30);
      return out;
    });
    await page.evaluate(() => { const g = window.__game; g.renderFrame?.(1 / 30); });
    await snap('heli_flying');
  }
  report.errors = log.slice(0, 20);
} catch (e) {
  report.fail = String(e && e.stack || e);
} finally {
  console.log(JSON.stringify(report, null, 1));
  await browser.close();
  server.close();
}
