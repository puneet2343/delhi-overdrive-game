// A VIP convoy visit, end to end, on the real GPU (hidden Chrome): the game is stepped by hand (30 steps = 1 s),
// stages and car positions logged, pictures at every stage change and every few seconds while people move.
// Usage: node tools/convoy-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'convoyshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4354);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 120000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4354/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.$eval('#play', (b) => b.click()); await new Promise((r) => setTimeout(r, 3000));
  const plan = await page.evaluate(() => {
    const g = window.__game, E = g.world.estate;
    cancelAnimationFrame(g.raf); g.raf = 0; g.introT = -1;
    for (const el of document.querySelectorAll('body *')) if (el.tagName !== 'CANVAS' && !el.querySelector('canvas')) el.style.visibility = 'hidden';
    const po = E.porches.find((p) => p.big);
    // stand off the porch, to one side, looking at it
    const pl = g.player; pl.x = po.x + po.dx * (po.D + 24) + po.ux * 14; pl.z = po.z + po.dz * (po.D + 24) + po.uz * 14;
    g.convoy.next = 0;
    for (let i = 0; i < 400 && g.convoy.stage === 'idle'; i++) g.step(1 / 30);   // planning is spread over frames (~3 ms each)
    const C = g.convoy, dbg = E.porches.filter((p) => p.big).map((p) => E.vehicleGates.map((gt) => { const o = p.D + 2 + p.steps * 0.2 + 3.2; const st = { x: p.x + p.dx * o, z: p.z + p.dz * o }; return Math.round(Math.hypot(gt.x - st.x, gt.z - st.z)); }).join(' ')).join(' / ');
    const hits = E.porches.filter((p) => p.big).map((p) => { const out = []; for (const o of [12, 16, 20, 26, 34]) { const x = p.x + p.dx * o, z = p.z + p.dz * o; const ss = g.world.solids.query(x, z, 3.2, []).filter((q) => q.kind === 'circle' ? Math.hypot(x - q.x, z - q.z) < q.r + 2.2 : (x > q.minx - 2.2 && x < q.maxx + 2.2 && z > q.minz - 2.2 && z < q.maxz + 2.2)); out.push(o + ':' + ss.map((q) => q.kind === 'circle' ? 'c' + q.r.toFixed(1) : 'p' + q.pts.length + '/' + Math.round(q.maxx - q.minx) + 'x' + Math.round(q.maxz - q.minz) + '/top' + (q.top ?? '-')).join('+')); } return p.name + ' ' + out.join(' '); });
    return { hits, why: C.why, dbg, stage: g.convoy.stage, porch: g.convoy.porch?.name, gates: E.vehicleGates.length, route: g.convoy.route?.length, inside: g.convoy.inside, exit: g.convoy.exitRoute?.length };
  });
  console.log('plan', JSON.stringify(plan));
  let last = '', shot = 0;
  for (let s = 0; s < 330; s++) {
    const r = await page.evaluate(() => {
      const g = window.__game, C = g.convoy, pl = g.player;
      const po = C.porch;
      if (C.stage === 'inbound' && C.cars[0]) { const v = C.cars[0].v; pl.x = v.x - Math.cos(v.h) * 16; pl.z = v.z - Math.sin(v.h) * 16; g.camYaw = v.h; }
      else if (po) { const P = C.porch ?? po, side = ['unload', 'walkIn', 'load'].includes(C.stage) ? 9 : 13; pl.x = P.x + P.dx * (P.D + 15) + P.ux * side; pl.z = P.z + P.dz * (P.D + 15) + P.uz * side; const look = { x: P.x + P.dx * (P.D + 4), z: P.z + P.dz * (P.D + 4) }; g.camYaw = Math.atan2(look.z - pl.z, look.x - pl.x); }
      if (C.stage === 'inside' && C.next > 6) C.next = 6;
      if (C.stage === 'inbound' && C.t > 45) { const v = C.cars[0].v; window.__stuck = { x: v.x, z: v.z, h: v.h, near: g.world.solids.query(v.x, v.z, 6, []).map((q) => q.kind === 'circle' ? 'c' + q.r.toFixed(1) + '@' + Math.round(Math.hypot(q.x - v.x, q.z - v.z)) : 'p' + q.pts.length + ' ' + Math.round(q.maxx - q.minx) + 'x' + Math.round(q.maxz - q.minz) + ' top' + q.top).join(' '), cars: g.traffic.vehicles.filter((o) => o !== v && Math.hypot(o.x - v.x, o.z - v.z) < 8).map((o) => o.type + '/' + o.driver).join(',') }; }
      for (let i = 0; i < 30; i++) g.step(1 / 30);
      return { dbg: C.dbg, lead: C.cars[0] ? `s${C.cars[0].s.toFixed(0)}/${C.cum[C.cum.length - 1].toFixed(0)} h${C.cars[0].v.h.toFixed(2)} drv${C.cars[0].v.driver}` : '', stage: C.stage, t: +C.t.toFixed(1), cars: C.cars.map((c) => `${Math.round(Math.hypot(c.v.x - C.stopAt.x, c.v.z - C.stopAt.z))}m@${c.v.speed.toFixed(1)}`).join(' '),
        pso: C.pso.map((p) => (p.dead ? 'in' : p.task?.kind ?? 'free')).join(','), crew: C.crew.map((p) => (p.dead ? 'in' : p.task?.kind ?? 'free')).join(','),
        vip: C.vip ? (C.vip.group.visible ? 'o=' + ((C.vip.group.position.x - po.x) * po.dx + (C.vip.group.position.z - po.z) * po.dz).toFixed(1) : 'hidden') : '-', door: +C.doorOpen.toFixed(2) };
    });
    const changed = r.stage !== last;
    if (changed || s % 15 === 0) console.log(s, JSON.stringify(r));
    if (changed || (['unload', 'walkIn', 'walkOut', 'load'].includes(r.stage) && s % 3 === 0) || (r.stage === 'inbound' && s % 10 === 5)) await page.screenshot({ path: `${shotDir}/c${String(shot++).padStart(2, '0')}_${r.stage}.png` });
    last = r.stage;
    if (r.stage === 'idle' && s > 5) break;
  }
  console.log('stuck', JSON.stringify(await page.evaluate(() => window.__stuck ?? null)));
  console.log('errors', errs.length, errs.slice(0, 5).join(' | '));
} finally { await browser.close(); server.close(); }
