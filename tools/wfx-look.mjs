// Close look at every gun's firing effects, in a controlled spot: the player stands square to a flat building wall
// ~6 m away and fires; frames are grabbed from the game camera at set times after the shot, plus a side camera
// beside the muzzle on the shot frame (the flash shape). Also the road, grass, a car (metal + glass) with the AK.
// Usage: node tools/wfx-look.mjs <outDir> <shotDir> [guns=pistol,uzi,...] [surfaces=wall,road,grass,car,tree]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'wfxlook', gunsArg = '', surfArg = 'wall,road,grass,car,tree'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.ktx2': 'application/octet-stream' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4372);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 900000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GUNS = { pistol: 'Digit1', uzi: 'Digit6', shotgun: 'Digit7', ak: 'Digit2', m416: 'Digit8', sniper: 'Digit3', minigun: 'Digit9', rpg: 'Digit4' };
const guns = gunsArg ? gunsArg.split(',') : Object.keys(GUNS);
const surfs = surfArg.split(',');
const save = (url, file) => { if (url) fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64')); };
const t00 = Date.now();
// every log line also goes straight to stderr (so a hang shows where it stopped); a watchdog ends a stuck run
const log = new Proxy([], { get: (a, k) => k === 'push' ? (...v) => { console.error(`[${((Date.now() - t00) / 1000).toFixed(0)}s] ${v.join(' ')}`); return a.push(...v); } : a[k] });
const errs = [];
setTimeout(() => { console.error('WATCHDOG: run took over 9 min'); console.log(JSON.stringify({ log: [...log], errors: errs, watchdog: true }, null, 1)); process.exit(2); }, 540000).unref();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4372/?fps', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  log.push('menu up');
  await page.$eval('#play', (b) => b.click()); await sleep(5000);
  log.push('game started');
  await page.evaluate(() => {
    const g = window.__game, T = window.__THREE;
    g.hurtPlayer = () => {}; g.onShot = () => {};
    // full resolution for the pictures
    g.maxPixelRatio = 1; g.pixelRatio = 1; g.renderer.setPixelRatio(1);
    const side = new T.PerspectiveCamera(38, 16 / 9, 0.05, 200);
    window.__cap = null;
    const orig = g.renderFrame.bind(g);
    g.renderFrame = (dt) => {
      orig(dt);
      const c = window.__cap; if (!c) return;
      const now = performance.now();
      if (!c.t0) { if (g.arsenal.shots > c.s0) { c.t0 = now; c.main.push(g.renderer.domElement.toDataURL('image/jpeg', 0.92)); c.next = 1;
        // side view on the shot frame: beside the muzzle, looking across the barrel
        const a = g.arsenal, mz = a.muzzle(new T.Vector3()), d = g.camRay.direction.clone(); d.y = 0; d.normalize();
        const r = new T.Vector3(-d.z, 0, d.x);
        side.position.copy(mz).addScaledVector(r, 1.1).addScaledVector(d, 0.35); side.position.y += 0.08; side.lookAt(mz.clone().addScaledVector(d, 0.3));
        side.aspect = g.renderer.domElement.width / g.renderer.domElement.height; side.updateProjectionMatrix();
        g.renderer.render(g.scene, side); c.side = g.renderer.domElement.toDataURL('image/jpeg', 0.92);
        g.renderer.render(g.scene, g.camera); } return; }
      if (c.next <= c.times.length && now - c.t0 >= c.times[c.next - 1]) {
        if (c.fixed) { g.renderer.render(g.scene, window.__fixedCam); c.main.push(g.renderer.domElement.toDataURL('image/jpeg', 0.92)); g.renderer.render(g.scene, g.camera); }
        else c.main.push(g.renderer.domElement.toDataURL('image/jpeg', 0.92));
        c.next++; }
      if (c.next > c.times.length) { c.done = true; window.__cap = null; }
    };
    // a flat wall: from the player outwards on a grid, a standing spot (not inside anything) with a concrete face
    // 5.5-7 m ahead, square to the view, and the same face 1.5 m either side
    window.__findSpot = (kind) => {
      const pl = g.player, V = T.Vector3, w = g.world;
      const tries = [];
      for (let i = -20; i <= 20; i++) for (let j = -20; j <= 20; j++) tries.push([pl.x + i * 5, pl.z + j * 5]);
      tries.sort((a, b) => Math.hypot(a[0] - pl.x, a[1] - pl.z) - Math.hypot(b[0] - pl.x, b[1] - pl.z));
      for (const [x, z] of tries) {
        if (w.solidAt(x, z, 0)) continue;
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2, d = new V(Math.cos(a), 0, Math.sin(a));
          if (kind === 'wall' || kind === 'tree') {
            const h = g.arsenal.trace(new V(x, 1.5, z), d, 12, false);
            const want = kind === 'wall' ? 'concrete' : 'wood';
            if (h.mat !== want || !h.n) continue;
            const dot = Math.abs(h.n.x * d.x + h.n.z * d.z);
            if (kind === 'wall' && (h.dist < 5.5 || h.dist > 7 || dot < 0.93)) continue;
            if (kind === 'tree' && (h.dist < 3.5 || h.dist > 6)) continue;
            if (kind === 'wall') {
              const r = new V(-d.z, 0, d.x); let ok = true;
              for (const s of [-1.5, 1.5]) { const h2 = g.arsenal.trace(new V(x + r.x * s, 1.5, z + r.z * s), d, 12, false); if (h2.mat !== 'concrete' || Math.abs(h2.dist - h.dist) > 0.4) ok = false; }
              if (!ok) continue;
            }
            return { x, z, a, dist: h.dist };
          } else {
            const surf = w.surfaceAt ? w.surfaceAt(x + d.x * 7, z + d.z * 7, 0.1) : null;
            if (kind === 'road' && surf === 'road') return { x, z, a, dist: 7 };
            if (kind === 'grass' && surf === 'grass') return { x, z, a, dist: 7 };
          }
        }
      }
      return null;
    };
  });
  const place = (s, pitch) => page.evaluate((s, pitch) => { const g = window.__game, pl = g.player; pl.x = s.x; pl.z = s.z; pl.h = s.a; g.camYaw = s.a; g.camPitch = pitch; }, s, pitch);
  // pressing the key of the gun already in hand puts it away: only press when switching
  const equip = async (id) => { if (await page.evaluate(() => window.__game.arsenal.current) !== id) { await page.keyboard.press(GUNS[id]); await sleep(1300); } };
  const fire = async (id, holdMs, times, pitch, s, tag) => {
    await equip(id);
    await page.evaluate((id) => { const g = window.__game; g.arsenal.ammo[id] = 999; }, id);
    await place(s, pitch);
    await page.mouse.down({ button: 'right' }); await sleep(900);
    await place(s, pitch);
    await sleep(150);
    await page.evaluate((times) => { window.__cap = { s0: window.__game.arsenal.shots, t0: 0, times, main: [], side: null, next: 0 }; window.__capRef = window.__cap; }, times);
    await page.mouse.down({ button: 'left' }); await sleep(holdMs); await page.mouse.up({ button: 'left' });
    await sleep(Math.max(...times) + 400);
    const c = await page.evaluate(() => { const c = window.__capRef; return { main: c.main, side: c.side, n: window.__game.arsenal.shots - c.s0 }; });
    c.main.forEach((u, i) => save(u, `${shotDir}/${tag}_${i}.jpg`));
    save(c.side, `${shotDir}/${tag}_side.jpg`);
    await page.mouse.up({ button: 'right' });
    const st = await page.evaluate(() => { const g = window.__game, p = g.player, a = g.arsenal; return { cur: a.current, ammo: a.ammo[a.current], ready: a.ready, reloadT: a.reloadT, aimK: g.aimK, wheel: g.wheelOn, veh: !!p.vehicle, dead: !!p.dead, pos: [p.x.toFixed(1), p.y.toFixed(1), p.z.toFixed(1)], menu: g.menu, running: g.running }; });
    log.push(`${tag}: shots ${c.n}, frames ${c.main.length}` + (c.n ? '' : ' ' + JSON.stringify(st)));
    await sleep(700);
  };
  const T_SINGLE = [40, 120, 400, 1200, 2500];
  // recoil: a fixed camera 2.6 m to the right of the shooter, chest high; frames through the first 0.3 s
  if (surfs.includes('recoil')) {
    const s = await page.evaluate(() => window.__findSpot('wall'));
    for (const id of guns) {
      await equip(id);
      await page.evaluate((id) => { window.__game.arsenal.ammo[id] = 999; }, id);
      await place(s, 0.02);
      await page.mouse.down({ button: 'right' }); await sleep(1000); await place(s, 0.02); await sleep(200);
      await page.evaluate(() => {
        const g = window.__game, T = window.__THREE, pl = g.player, f = new T.Vector3(Math.cos(pl.h), 0, Math.sin(pl.h)), r = new T.Vector3(-f.z, 0, f.x);
        const cam = window.__fixedCam = window.__fixedCam || new T.PerspectiveCamera(34, 16 / 9, 0.05, 300);
        cam.position.set(pl.x + r.x * 2.6 + f.x * 0.5, pl.y + 1.45, pl.z + r.z * 2.6 + f.z * 0.5); cam.lookAt(pl.x + f.x * 0.4, pl.y + 1.35, pl.z + f.z * 0.4);
        cam.aspect = g.renderer.domElement.width / g.renderer.domElement.height; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
        window.__cap = { s0: g.arsenal.shots, t0: 0, times: [16, 33, 50, 80, 120, 180, 260, 400], main: [], side: null, next: 0, fixed: true }; window.__capRef = window.__cap;
      });
      await page.mouse.down({ button: 'left' }); await sleep(40); await page.mouse.up({ button: 'left' });
      await sleep(900);
      const c = await page.evaluate(() => ({ main: window.__capRef.main }));
      c.main.forEach((u, i) => save(u, `${shotDir}/recoil_${id}_${i}.jpg`));
      await page.mouse.up({ button: 'right' });
      log.push(`recoil_${id}: frames ${c.main.length}`);
      await sleep(600);
    }
  }
  if (surfs.includes('wall')) {
    const s = await page.evaluate(() => window.__findSpot('wall'));
    log.push('wall spot ' + JSON.stringify(s));
    if (s) for (const id of guns) {
      const auto = id === 'uzi' || id === 'ak' || id === 'm416' || id === 'minigun';
      await fire(id, id === 'minigun' ? 1500 : auto ? 450 : 40, T_SINGLE, 0.02, s, `wall_${id}`);
    }
  }
  for (const kind of ['road', 'grass', 'tree']) {
    if (!surfs.includes(kind)) continue;
    const s = await page.evaluate((k) => window.__findSpot(k), kind);
    log.push(`${kind} spot ` + JSON.stringify(s));
    if (s) await fire('ak', 40, T_SINGLE, kind === 'tree' ? 0.05 : 0.3, s, `${kind}_ak`);
  }
  if (surfs.includes('car')) {
    const s = await page.evaluate(() => {
      const g = window.__game, pl = g.player;
      const v = g.traffic.vehicles.filter((v) => !v.dead && v.type === 'car').sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
      if (!v) return null;
      v.ai = null; v.driver = null; v.vx = v.vz = 0;
      const x = v.x - Math.cos(v.h + 1.57) * 6, z = v.z - Math.sin(v.h + 1.57) * 6;
      return { x, z, a: Math.atan2(v.z - z, v.x - x), d: Math.hypot(v.x - pl.x, v.z - pl.z) };
    });
    log.push('car spot ' + JSON.stringify(s));
    if (s) { await fire('ak', 40, T_SINGLE, 0.12, s, 'car_body'); await fire('pistol', 40, T_SINGLE, -0.02, s, 'car_glass'); }
  }
} catch (e) { log.push('CRASH ' + (e.stack || e)); }
console.log(JSON.stringify({ log, errors: errs }, null, 1));
await browser.close(); server.close();
