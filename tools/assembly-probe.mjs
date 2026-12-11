// Parliament at work, on the real GPU (hidden Chrome): pictures of both Houses in session and of the security
// checkpoints, session state over time, load time and frame cost inside the chamber.
// Usage: node tools/assembly-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'asmshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4353);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  const t0 = Date.now();
  await page.goto('http://localhost:4353/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  console.log('load s', ((Date.now() - t0) / 1000).toFixed(1));
  await page.evaluate(() => document.querySelector('#play').click()); await sleep(3000);
  const info = await page.evaluate(() => {
    const g = window.__game, A = g.assembly;
    cancelAnimationFrame(g.raf); g.raf = 0; g.introT = -1; g.step = () => {}; g.renderFrame = () => {};   // the game's own loop runs on, doing nothing
    for (const el of document.querySelectorAll('body *')) if (el.tagName !== 'CANVAS' && !el.querySelector('canvas')) el.style.visibility = 'hidden';
    if (!A) return null;
    return { houses: A.houses.map((h) => ({ kind: h.c.kind, seats: h.c.seats.length, present: h.present, variants: h.variants.length })), guards: A.guards.length, buildMs: Math.round(A.buildMs), porches: g.world.estate.porches.map((p) => ({ big: p.big, name: p.name })) };
  });
  console.log('assembly', JSON.stringify(info));
  // a frame of the whole game at a camera spot (game step + render), n times
  const at = async (name, cam, look, fov = 62, steps = 12, sitAt = null) => {
    const r = await page.evaluate((cam, look, fov, steps, sitAt) => {
      const g = window.__game, A = g.assembly;
      if (sitAt !== null) g.t = sitAt;   // session clock
      const pl = g.player; pl.x = cam[0]; pl.z = cam[2];
      let ms = 0;
      for (let i = 0; i < steps; i++) {
        g.camera.position.set(cam[0], cam[1], cam[2]); g.camera.fov = fov; g.camera.updateProjectionMatrix(); g.camera.lookAt(look[0], look[1], look[2]);
        g.world.update(cam[0], cam[2]); g.world.estate?.update(g.t);
        if (i === steps - 1) for (const h of A.houses) h.lodT = 0;   // the near / light sets as the game has them 0.35 s after a camera move
        const a = performance.now(); A.update(1 / 30); ms += performance.now() - a;
        for (const p of g.peds) if (p.task) g.duties.step(p, 1 / 30);
        g.t += 1 / 30;
        const H = g.player.human?.constructor; if (H?.cam) { H.cam.x = cam[0]; H.cam.z = cam[2]; }
        window.__finishOutfits?.(); g.scene.updateMatrixWorld(true);   // as the game's frame does for what is visible
        g.renderer.render(g.scene, g.camera);
      }
      const info = g.renderer.info.render;
      return { asmMs: +(ms / steps).toFixed(2), tris: info.triangles, calls: info.calls, houses: A.houses.map((h) => `${h.c.kind}:${h.present}${h.orator ? ' speaking:' + h.orator : ''} actors:${h.actors.map((a) => a.mode).join(',')}`).join(' | ') };
    }, cam, look, fov, steps, sitAt);
    await page.screenshot({ path: `${shotDir}/${name}.png` });
    console.log(name, JSON.stringify(r));
  };
  const ch = await page.evaluate(() => window.__game.world.estate.chambers.map((c) => ({ kind: c.kind, M: c.M, n: [c.nx, c.nz], u: [c.ux, c.uz], S: c.S })));
  for (const c of ch) {
    const [mx, mz] = c.M, [nx, nz] = c.n, [ux, uz] = c.u;
    // from the back gallery towards the chair, in session (t=120 of the cycle)
    const sit = c.kind === 'lok' ? 120 : 120 - 140 + 300;
    await at(`${c.kind}_gallery`, [mx + nx * 19, 7.5, mz + nz * 19], [mx + nx * 3, 2.5, mz + nz * 3], 66, 14, sit);
    await at(`${c.kind}_floor`, [mx + nx * 7 + ux * 5, 2.4, mz + nz * 7 + uz * 5], [mx + nx * 18 - ux * 4, 1.4, mz + nz * 18 - uz * 4], 66, 8);
    await at(`${c.kind}_chair`, [mx + nx * 13, 3.2, mz + nz * 13], [mx + nx * 2, 2.6, mz + nz * 2], 55, 8);
  }

  // ---- people in motion (Lok Sabha): arrivals, a member rising to speak, close-ups of the clothes
  const L = ch.find((c) => c.kind === 'lok');
  {
    const [mx, mz] = L.M, [nx, nz] = L.n, [ux, uz] = L.u;
    const gal = [mx + nx * 19, 7.5, mz + nz * 19], look = [mx + nx * 6, 1.5, mz + nz * 6];
    await at('lok_arrive0', gal, look, 70, 30, 8);
    await at('lok_arrive1', gal, look, 70, 150);
    const walker = await page.evaluate(() => { const h = window.__game.assembly.houses.find((x) => x.c.kind === 'lok'); const a = h.actors.find((x) => x.mode === 'walk'); if (!a) return null; const p = a.hu.group.position; return [p.x, p.y, p.z, a.hu.group.rotation.y]; });
    console.log('walker', JSON.stringify(walker));
    if (walker) {
      const [x, y, z, ry] = walker, fx = Math.cos(-ry), fz = Math.sin(-ry);
      await at('lok_walker', [x + fx * 3.2 + fz * 1.2, y + 1.6, z + fz * 3.2 - fx * 1.2], [x, y + 1.0, z], 50, 1);
    }
    // a speaker rising: jump into the sitting, force a new orator, catch them half way up and speaking
    await page.evaluate(() => { const h = window.__game.assembly.houses.find((x) => x.c.kind === 'lok'); for (const a of h.actors) h.group.remove(a.hu.group); h.actors = []; h.nextOrator = 0; });
    await at('lok_sit', gal, look, 70, 4, 120);
    const ora = async (name, steps) => {
      await at(name + '_tmp', gal, look, 70, steps);
      const o = await page.evaluate(() => { const h = window.__game.assembly.houses.find((x) => x.c.kind === 'lok'); const a = h.actors.find((x) => x.orator || x.mode === 'sit'); if (!a) return null; const p = a.hu.group.position, q = a.hu.group.rotation.y; return [p.x, p.y, p.z, q, a.mode, +a.k.toFixed(2)]; });
      console.log(name, JSON.stringify(o));
      if (!o) return;
      const [x, y, z, ry] = o, fx = Math.cos(-ry), fz = Math.sin(-ry);
      await at(name, [x + fx * 2.6 - fz * 1.4, y + 1.5, z + fz * 2.6 + fx * 1.4], [x, y + 0.9, z], 50, 1);
    };
    await ora('rise_a', 1); await ora('rise_b', 18); await ora('rise_c', 30); await ora('speaking', 60);
    // close-ups of the benches (clothes, skin, hair)
    const s0 = await page.evaluate(() => { const h = window.__game.assembly.houses.find((x) => x.c.kind === 'lok'); const i = h.occ.findIndex((o, k) => o && h.c.seats[k].row === 2); const e = h.c.seats[i].m.elements; return [e[12], e[13], e[14], e[0], e[2]]; });
    const [sx, sy, sz, fx, fz] = s0;
    await at('bench_close', [sx + fx * 3.0 - fz * 1.5, sy + 1.7, sz + fz * 3.0 + fx * 1.5], [sx - fz * 1.2, sy + 0.8, sz + fx * 1.2], 55, 4);
    await at('bench_side', [sx - fz * 4 + fx * 0.6, sy + 1.4, sz + fx * 4 + fz * 0.6], [sx, sy + 0.8, sz], 50, 2);
  }
  // security: each public porch from the front, a little to the side
  const po = await page.evaluate(() => window.__game.world.estate.porches.map(({ leaves, ...p }) => p));
  // let guards be posted (they appear only where unseen: look away first)
  await page.evaluate(() => { const g = window.__game; g.camera.position.set(0, 400, 0); g.camera.lookAt(0, 0, 1); for (let i = 0; i < 120; i++) g.assembly.update(1 / 30); });
  let k = 0;
  for (const p of po) {
    if (k > 3) break;
    const cx = p.x + p.dx * (p.D + 9) + p.ux * 4, cz = p.z + p.dz * (p.D + 9) + p.uz * 4;
    await at(`porch_${k++}_${p.big ? 'big' : 'public'}`, [cx, 2.2, cz], [p.x + p.dx * 2, 1.6, p.z + p.dz * 2], 62, 6);
  }
  console.log('guards', await page.evaluate(() => window.__game.assembly.guards.map((g) => (g.p ? (g.p.task?.kind ?? 'free') : 'none')).join(',')));
  console.log('errors', errs.length, errs.slice(0, 6).join(' | '));
} finally { await browser.close(); server.close(); }
