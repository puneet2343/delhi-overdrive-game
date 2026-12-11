// Parliament precinct (phase 2): offices, media point, press gallery, corridor staff. Usage: node tools/precinct-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'precshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4355);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  const t0 = Date.now();
  await page.goto('http://localhost:4355/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  console.log('load s', ((Date.now() - t0) / 1000).toFixed(1));
  await page.click('#play'); await sleep(3000);
  const info = await page.evaluate(() => {
    const g = window.__game, A = g.assembly;
    cancelAnimationFrame(g.raf); g.raf = 0; g.introT = -1;
    for (const el of document.querySelectorAll('body *')) if (el.tagName !== 'CANVAS' && !el.querySelector('canvas')) el.style.visibility = 'hidden';
    if (!A) return null;
    return { houses: A.houses.map((h) => ({ kind: h.c.kind, seats: h.c.seats.length, present: h.present, variants: h.variants.length })), guards: A.guards.length, buildMs: Math.round(A.buildMs), porches: g.world.estate.porches.map((p) => ({ big: p.big, name: p.name })) };
  });

  const est = await page.evaluate(() => { const E = window.__game.world.estate; return { offices: E.offices.map((o) => ({ c: o.c, u: o.u, n: o.n, seat: o.seat, door: o.door, title: o.title })), media: E.media, spots: E.staffSpots.length, gal: E.galleries.length, press: E.galleries.filter((g) => g.press).length, chambers: E.chambers.map((c) => ({ kind: c.kind, M: c.M, n: [c.nx, c.nz], u: [c.ux, c.uz] })), build: window.__game.precinct?.buildMs }; });
  console.log('estate', JSON.stringify({ offices: est.offices.map((o) => o.title), spots: est.spots, gal: est.gal, press: est.press, media: !!est.media, build: est.build }));
  const at = async (name, cam, look, fov = 62, steps = 12) => {
    const r = await page.evaluate((cam, look, fov, steps) => {
      const g = window.__game, A = g.assembly, Pr = g.precinct;
      const pl = g.player; pl.x = cam[0]; pl.z = cam[2]; if (pl.group) pl.group.visible = false;
      let ms = 0;
      for (let i = 0; i < steps; i++) {
        g.camera.position.set(cam[0], cam[1], cam[2]); g.camera.fov = fov; g.camera.updateProjectionMatrix(); g.camera.lookAt(look[0], look[1], look[2]);
        g.world.update(cam[0], cam[2]); g.world.estate?.update(g.t);
        A.update(1 / 30);
        const a = performance.now(); Pr.update(1 / 30); ms = Math.max(ms, performance.now() - a);
        g.t += 1 / 30;
        g.renderer.render(g.scene, g.camera);
      }
      const info = g.renderer.info.render;
      return { precMaxMs: +ms.toFixed(1), tris: info.triangles, calls: info.calls, walkers: Pr.walkers.map((w) => (w.to >= 0 ? 'walk' : 'wait') + (w.hu.group.visible ? '' : '-')).join(','), paths: Pr.paths.size, media: Pr.media ? (Pr.media.on ? 'briefing' : 'idle') : '-' };
    }, cam, look, fov, steps);
    await page.screenshot({ path: `${shotDir}/${name}.png` });
    console.log(name, JSON.stringify(r));
  };
  // offices: from the doorway, and looking back at the door; the nameplate from the foyer
  for (const [i, o] of est.offices.slice(0, 3).entries()) {
    const [cx, cz] = o.c, [ux, uz] = o.u, [nx, nz] = o.n;
    await at(`office${i}_in`, [cx - ux * 3.6 - nx * 2.2, 1.65, cz - uz * 3.6 - nz * 2.2], [cx + ux * 0.7 + nx * 2.2, 1.0, cz + uz * 0.7 + nz * 2.2], 70, 6);
    await at(`office${i}_desk`, [cx + ux * 0.7 + nx * -0.6, 1.55, cz + uz * 0.7 + nz * -0.6], [cx + ux * 0.7 + nx * 2.3, 1.1, cz + uz * 0.7 + nz * 2.3], 60, 4);
    const d = o.door;
    await at(`office${i}_plate`, [d[0] - nx * 2.2 - ux * 1.2, 1.7, d[1] - nz * 2.2 - uz * 1.2], [d[0] + nx * 1 - ux * 1.4, 1.6, d[1] + nz * 1 - uz * 1.4], 60, 3);
  }
  // the media point: wait for a briefing
  if (est.media) {
    const m = est.media;
    await page.evaluate(() => { const M = window.__game.precinct.media; if (M) { M.on = false; M.next = 0.05; } });
    const cx = m.mic[0] + m.dx * 9 + -m.dz * 6, cz = m.mic[1] + m.dz * 9 + m.dx * 6;
    await at('media_wide', [cx, 3.2, cz], [m.mic[0], 1.2, m.mic[1]], 60, 30);
    await at('media_close', [m.mic[0] + m.dx * 3.2 - m.dz * 2.2, 1.7, m.mic[1] + m.dz * 3.2 + m.dx * 2.2], [m.mic[0] - m.dx * 0.5, 1.3, m.mic[1] - m.dz * 0.5], 55, 20);
    await at('media_front', [m.mic[0] - m.dx * 2.5, 1.7, m.mic[1] - m.dz * 2.5], [m.mic[0] + m.dx * 5, 1.2, m.mic[1] + m.dz * 5], 65, 10);
  }
  // press gallery above the chair
  for (const c of est.chambers) {
    const [mx, mz] = c.M, [nx, nz] = c.n;
    await at(`${c.kind}_press`, [mx + nx * 24, 9.5, mz + nz * 24], [mx + nx * 2, 10.2, mz + nz * 2], 55, 6);
  }
  // corridor staff: run a minute of game time near the hall, then look down a foyer
  const f = await page.evaluate(() => window.__game.world.estate.staffSpots.filter((s) => s.kind === 'foyer').map((s) => s.p));
  const h = await page.evaluate(() => window.__game.world.estate.staffSpots.filter((s) => s.kind === 'hall').map((s) => s.p));
  if (f.length && h.length) {
    const t0 = Date.now();
    await at('staff_warm', [h[0][0], 1.7, h[0][1]], [f[0][0], 1.5, f[0][1]], 70, 600);
    console.log('warm s', ((Date.now() - t0) / 1000).toFixed(1));
    await at('staff_foyer', [f[0][0], 1.7, f[0][1]], [h[0][0], 1.4, h[0][1]], 70, 300);
    await at('staff_hall', [h[0][0], 2.2, h[0][1]], [h[1 % h.length][0], 1.4, h[1 % h.length][1]], 75, 300);
    // behind a walker who is on the move
    for (let k = 0; k < 3; k++) {
      const w = await page.evaluate(() => { const ws = window.__game.precinct.walkers.filter((w) => w.to >= 0); const w = ws[Math.floor(Math.random() * ws.length)]; if (!w) return null; const g = w.hu.group; return [g.position.x, g.position.z, -g.rotation.y]; });
      if (w) await at(`staff_follow${k}`, [w[0] - Math.cos(w[2]) * 4, 1.9, w[1] - Math.sin(w[2]) * 4], [w[0] + Math.cos(w[2]) * 3, 1.2, w[1] + Math.sin(w[2]) * 3], 65, 2);
      await at('staff_tick', [h[0][0], 1.7, h[0][1]], [f[0][0], 1.5, f[0][1]], 70, 60);
    }
    await at('staff_hall2', [h[1 % h.length][0], 2.2, h[1 % h.length][1]], [h[0][0], 1.4, h[0][1]], 75, 300);
  }
  console.log('errors', errs.length, errs.slice(0, 8).join(' | '));
} finally { await browser.close(); server.close(); }
