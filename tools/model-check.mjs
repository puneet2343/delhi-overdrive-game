// One look at each vehicle model in the game: outside with the doors open and lamps on, from behind, and the
// driver's view; prints doors, wheels, steering wheel, needles, size and spec. GPU=1 uses the graphics card.
// Usage: node tools/model-check.mjs <outDir> <shotDir> type:model[,type:model...]   e.g. car:gclass,bus:service
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'modelcheck', list = 'car:gclass,car:rangerover'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const port = 4399;
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(port);
const gl = process.env.GPU === '1' ? ['--use-angle=d3d11', '--enable-gpu'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 900000, args: [...gl, '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || m.type() === 'warn') errs.push(m.type() + ': ' + m.text()); });
  await page.setViewport({ width: 900, height: 560 });
  await page.evaluateOnNewDocument(() => { localStorage.setItem('do_hud_off', '1'); });
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 }); await page.$eval('#play', (b) => b.click());
  await new Promise((r) => setTimeout(r, 3000));
  for (const item of list.split(',')) {
    const [type, model] = item.split(':');
    const info = await page.evaluate((type, model) => {
      const g = window.__game, { Vehicle, forceModel } = window.__dbg;
      cancelAnimationFrame(g.raf); g.raf = 0;
      for (const v of [...g.traffic.vehicles]) if (v !== g.player.vehicle && !v.keep) g.traffic.remove(v);
      g.traffic.target = 0;
      forceModel(model); const v = new Vehicle(type);
      // an open stretch of road: the player's start, the car 12 m ahead on the road heading
      const h = g.start0?.h ?? 0;
      const s0 = g.start0 ?? g.player; v.x = s0.x + Math.cos(h) * 14; v.z = s0.z + Math.sin(h) * 14; v.h = h; v.y = 0.08; g.scene.add(v.group);
      g.player.group && (g.player.group.visible = false);
      window.__mv = v;
      v.group.position.set(v.x, v.y, v.z); v.group.rotation.y = -v.h; v.group.updateMatrixWorld(true);
      const T = window.__dbg.THREE || v.group.position.constructor;
      const bb = { min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
      v.group.traverse((o) => { if (o.isMesh && o.visible) { o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox; const e = o.matrixWorld.elements; for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) { const p = [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]]; for (let i = 0; i < 3; i++) { bb.min[i] = Math.min(bb.min[i], p[i]); bb.max[i] = Math.max(bb.max[i], p[i]); } } } });
      return { model, got: v.model, name: v.name, doors: v.doors.map((d) => d.key + ':' + d.kind), wheels: v.wheels?.length, steer: !!v.steerWheel, needles: v.needles.map((n) => n.key),
        lamps: v.lampList?.length ?? 0, sw: v.steerWheel ? (() => { const p = v.steerWheel.o.getWorldPosition(v.steerWheel.o.position.clone()); const dx = p.x - v.x, dz = p.z - v.z, c = Math.cos(v.h), s = Math.sin(v.h); return { fwd: +(dx * c + dz * s).toFixed(2), right: +(-dx * s + dz * c).toFixed(2), up: +(p.y - v.y).toFixed(2), R: v.steerWheel.o.userData.radius, hub: v.steerWheel.o.userData.hubParts }; })() : null, size: bb.max.map((m, i) => +(m - bb.min[i]).toFixed(2)), bottom: +(bb.min[1] - v.y).toFixed(2), spec: { kg: v.spec.mass, top: Math.round(v.spec.maxSpeed * 3.6), drv: v.spec.drv, cls: v.cfg.cls } };
    }, type, model);
    console.log(JSON.stringify(info));
    const views = [['front', 'open'], ['side', 'open'], ['rear', 'shut'], ['driver', 'shut']];
    for (const [tag, doors] of views) {
      await page.evaluate((tag, doors) => {
        const g = window.__game, v = window.__mv, { Vehicle } = window.__dbg;
        v.headMode = 2; v.braking = tag === 'rear'; v.driver = tag === 'driver' ? 'ai' : null;
        v.setDoor('all', doors === 'open');
        window.__t = (window.__t ?? 10) + 0.1; for (let i = 0; i < 90; i++) { window.__t += 1 / 30; v.sync(window.__t); }
        const fx = Math.cos(v.h), fz = Math.sin(v.h), L = v.cfg.length || 4.8;
        let cam, look, fov = 50;
        if (tag === 'front') { cam = [v.x + fx * L * 1.3 - fz * L * 0.9, 1.9, v.z + fz * L * 1.3 + fx * L * 0.9]; look = [v.x, 0.8, v.z]; }
        else if (tag === 'side') { cam = [v.x + fx * 0.3 - fz * L * 1.15, 1.6, v.z + fz * 0.3 + fx * L * 1.15]; look = [v.x, 0.9, v.z]; fov = 55; }
        else if (tag === 'rear') { cam = [v.x - fx * L * 1.35 + fz * L * 0.75, 1.8, v.z - fz * L * 1.35 - fx * L * 0.75]; look = [v.x, 0.8, v.z]; }
        else {
          v.group.updateMatrixWorld(true);
          const sw = v.steerWheel?.o; const p = sw ? sw.getWorldPosition(sw.position.clone()) : { x: v.x, y: v.y + 1.1, z: v.z };
          cam = [p.x - fx * 0.5, p.y + 0.22, p.z - fz * 0.5]; look = [p.x + fx * 2, p.y - 0.1, p.z + fz * 2]; fov = 75;
        }
        Vehicle.cam.x = cam[0]; Vehicle.cam.z = cam[2];
        window.__t += 1 / 30; v.sync(window.__t); v.group.updateMatrixWorld(true);
        g.world.update(cam[0], cam[2]);
        g.camera.position.set(cam[0], cam[1], cam[2]); g.camera.near = 0.05; g.camera.fov = fov; g.camera.updateProjectionMatrix();
        g.camera.lookAt(look[0], look[1], look[2]); g.camera.updateMatrixWorld(true);
        g.renderFrame(0);
      }, tag, doors);
      await page.screenshot({ path: path.join(shotDir, `${model}_${tag}.png`) });
    }
    await page.evaluate(() => { const g = window.__game; g.scene.remove(window.__mv.group); });
  }
  console.log('errors', errs.length ? errs.slice(0, 12) : 'none');
} finally { await browser.close(); server.close(); }
