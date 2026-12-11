// Fixed-camera pictures for before/after visual checks (hidden Chrome, real GPU, nothing on screen).
// Usage: node tools/look-shots.mjs <outDir> <shotDir> [port=4374]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'looks', port = '4374'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; } fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(+port);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play');
  await sleep(5000);
  await page.screenshot({ path: path.join(shotDir, '1_start.png') });
  const views = await page.evaluate(() => {
    const g = window.__game, THREE = window.__THREE;
    cancelAnimationFrame(g.raf); g.raf = 0;
    g.renderer.setPixelRatio(1); g.resize();
    document.querySelectorAll('#hud, .hud, #minimap, #guide, #hint, #banner, #toast').forEach((e) => (e.style.visibility = 'hidden'));
    const pl = g.player, out = [];
    // a car near the player, sun shadow on the road
    const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && v.realModel).sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z));
    const c = cars[0];
    if (c) out.push({ name: '2_car_shadow', cx: c.x + 6.5, cy: 3.2, cz: c.z + 4.5, tx: c.x, ty: 0.3, tz: c.z, fov: 55, sunAt: [c.x, c.z] });
    // Connaught Place colonnade: shop boards
    out.push({ name: '3_cp_boards', cx: -952 + 108, cy: 3.0, cz: -2210 + 50, tx: -952 + 140, ty: 4.3, tz: -2210 + 65, fov: 55 });
    out.push({ name: '3b_cp_boards_far', cx: -952 + 95, cy: 6, cz: -2210 - 10, tx: -952 + 160, ty: 4.5, tz: -2210 + 60, fov: 50 });
    // Parliament stone walls
    const z = g.world.estate?.zones[0];
    if (z) out.push({ name: '4_parliament_wall', cx: z.x + 75, cy: 8, cz: z.z + 75, tx: z.x, ty: 10, tz: z.z, fov: 55 });
    // a road sign board (first quad of the first atlas mesh in the signs group)
    // atlas boards: road signs (emissiveIntensity 0.12) and shop boards (0.25); a few quads of each, up close
    const boards = (ei, tag, step, k) => { let n = 0; g.world.group.traverse((o) => { if (!o.isMesh || !o.material?.emissiveMap || Math.abs(o.material.emissiveIntensity - ei) > 0.001) return; const p = o.geometry.attributes.position, nn = o.geometry.attributes.normal; for (let q = 0; q < k && (q * step + 2) * 6 < p.count; q++) { const b = q * step * 6; const x = (p.getX(b) + p.getX(b + 2)) / 2, y = (p.getY(b) + p.getY(b + 2)) / 2, z = (p.getZ(b) + p.getZ(b + 2)) / 2, nx = nn.getX(b), nz = nn.getZ(b); out.push({ name: `5_${tag}${n++}`, cx: x + nx * (ei > 0.2 ? 4 : 10), cy: y - (ei > 0.2 ? 0.8 : 1.5), cz: z + nz * (ei > 0.2 ? 4 : 10), tx: x, ty: y, tz: z, fov: 40 }); } }); };
    boards(0.12, 'sign', 7, 2); boards(0.25, 'shop', 13, 2);
    // a person ~25 m away (far body), zoomed in
    const ps = g.peds.filter((p) => !p.dead && p.human.real).map((p) => ({ p, d: Math.hypot(p.x - pl.x, p.z - pl.z) })).sort((a, b) => Math.abs(a.d - 25) - Math.abs(b.d - 25));
    const pp = ps[0]?.p;
    if (pp) { const ax = pp.x - pl.x, az = pp.z - pl.z, L = Math.hypot(ax, az) || 1; out.push({ name: '6_person_far', cx: pp.x - ax / L * 24, cy: 1.7, cz: pp.z - az / L * 24, tx: pp.x, ty: 1.0, tz: pp.z, fov: 9, person: true }); out.push({ name: '6b_person_near', cx: pp.x - ax / L * 4, cy: 1.6, cz: pp.z - az / L * 4, tx: pp.x, ty: 1.0, tz: pp.z, fov: 50 }); }
    window.__views = out;
    return out.map((v) => v.name);
  });
  for (let i = 0; i < views.length; i++) {
    await page.evaluate((i) => {
      const g = window.__game, v = window.__views[i], cam = g.camera;
      cam.position.set(v.cx, v.cy, v.cz); cam.fov = v.fov; cam.updateProjectionMatrix(); cam.lookAt(v.tx, v.ty, v.tz); cam.updateMatrixWorld();
      const S = window.__dbg.Vehicle; S.cam.x = v.cx; S.cam.z = v.cz;
      g.player.human.constructor.cam.x = v.cx; g.player.human.constructor.cam.z = v.cz;
      // shadow box follows the camera target for these stills
      const sx = v.tx, sz = v.tz; g.sun.position.set(sx + g.sunOff.x, g.sunOff.y, sz + g.sunOff.z); g.sun.target.position.set(sx, 0, sz); g.sun.target.updateMatrixWorld();
      g.world.update(v.cx, v.cz); g.nearTrees?.update(0.016, v.cx, v.cz);
      for (const veh of g.traffic.vehicles) veh.sync(g.t);
      for (const p of g.peds) { p.human.group.visible = Math.hypot(p.x - v.cx, p.z - v.cz) < 70; p.human.animate?.(0.016, 0); }
      for (let k = 0; k < 3; k++) g.renderFrame(0);
    }, i);
    await sleep(300);
    await page.screenshot({ path: path.join(shotDir, views[i] + '.png') });
  }
  console.log('shots', views.join(', '), 'errors', errs.length, errs.slice(0, 3));
} finally { await browser.close(); server.close(); }
