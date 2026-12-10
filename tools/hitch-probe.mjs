// Stutter hunt on the real GPU: drive for ~40 s with real keys, log every slow frame and what changed in it
// (shader compiles, vehicles / people spawned, geometries / textures added), split JS step vs render time,
// and a CPU profile of the worst moments.
// Usage: node tools/hitch-probe.mjs <outDir> [seconds]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out', secs = '40', vw = '1280', vh = '720'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(4327);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: +vw, height: +vh });
  const t0 = Date.now();
  await page.goto('http://localhost:4327/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  const loadMs = Date.now() - t0;
  await page.click('#play');
  await sleep(3000);
  await page.evaluate(() => {
    const g = window.__game; g.introT = -1;
    const pl = g.player;
    const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead);
    cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z));
    g.enterVehicle(cars[0]);
    // timing hooks
    const W = window.__hp = { frames: [], cur: null };
    const wrap = (obj, name, key) => { const f = obj[name]; obj[name] = function (...a) { const t = performance.now(); const r = f.apply(this, a); if (W.cur) W.cur[key] = (W.cur[key] || 0) + performance.now() - t; return r; }; };
    wrap(g, 'step', 'step'); wrap(g, 'renderFrame', 'render');
    // every Game method (time includes what it calls), and the busy helpers
    W.fn = {};
    const wrapFn = (obj, name, key) => { const f = obj[name]; if (typeof f !== 'function') return; obj[name] = function (...a) { const t = performance.now(); const r = f.apply(this, a); W.fn[key] = (W.fn[key] || 0) + performance.now() - t; return r; }; };
    const proto = Object.getPrototypeOf(g);
    for (const n of Object.getOwnPropertyNames(proto)) { if (['constructor', 'step', 'renderFrame'].includes(n)) continue; const d = Object.getOwnPropertyDescriptor(proto, n); if (d && typeof d.value === 'function') wrapFn(g, n, 'g.' + n); }
    const VP = window.__dbg.Vehicle.prototype;
    for (const n of Object.getOwnPropertyNames(VP)) { const d = Object.getOwnPropertyDescriptor(VP, n); if (d && typeof d.value === 'function' && n !== 'constructor') wrapFn(VP, n, 'veh.' + n); }
    for (const [o, nm] of [[g.traffic, 'traffic'], [g.police, 'police'], [g.world, 'world'], [g.effects, 'fx'], [g.props, 'props'], [g.nearTrees, 'trees'], [g.skids, 'skids'], [g.sound, 'sound']]) {
      if (!o) continue; const pr = Object.getPrototypeOf(o);
      for (const n of Object.getOwnPropertyNames(pr)) { const d = Object.getOwnPropertyDescriptor(pr, n); if (d && typeof d.value === 'function' && n !== 'constructor') wrapFn(o, n, nm + '.' + n); }
    }
    if (g.peds[0]) { const PP = Object.getPrototypeOf(g.peds[0]); for (const n of Object.getOwnPropertyNames(PP)) { const d = Object.getOwnPropertyDescriptor(PP, n); if (d && typeof d.value === 'function' && n !== 'constructor') wrapFn(PP, n, 'ped.' + n); }
      const HP = Object.getPrototypeOf(g.peds[0].human); for (const n of Object.getOwnPropertyNames(HP)) { const d = Object.getOwnPropertyDescriptor(HP, n); if (d && typeof d.value === 'function' && n !== 'constructor') wrapFn(HP, n, 'human.' + n); } }
    if (g.world.update) wrap(g.world, 'update', 'world');
    if (g.traffic.update) wrap(g.traffic, 'update', 'traffic');
    if (g.nearTrees?.update) wrap(g.nearTrees, 'update', 'trees');
    // which geometries reach the graphics chip for the first time (three.js adds a 'dispose' listener on upload)
    W.up = [];
    const BG = window.__THREE.BufferGeometry.prototype, ael = BG.addEventListener;
    BG.addEventListener = function (t, f) { if (t === 'dispose' && W.cur) W.up.push(this); return ael.call(this, t, f); };
    const owner = (geo) => { let hit = null; g.scene.traverse((o) => { if (!hit && o.geometry === geo) hit = o; }); if (!hit) return 'gone'; const path = []; for (let o = hit; o && o !== g.scene; o = o.parent) path.push(o.userData?.lod ? 'LOD' : (o.name || o.type)); const v = g.traffic.vehicles.find((v) => { let p = hit; while (p) { if (p === v.group) return true; p = p.parent; } return false; }); return (v ? 'veh:' + v.model + ' d' + Math.round(Math.hypot(v.x - g.player.x, v.z - g.player.z)) + ' ' : '') + path.slice(0, 5).join('<') + ' [' + geo.type + ' n' + (geo.attributes.position?.count ?? 0) + ' ' + Object.keys(geo.attributes).join(',') + ' ' + (hit.material?.name || hit.material?.type) + ']'; };
    let last = performance.now();
    const snap = () => ({ prog: g.renderer.info.programs.length, geo: g.renderer.info.memory.geometries, tex: g.renderer.info.memory.textures, veh: g.traffic.vehicles.length, peds: g.peds.length, pr: g.renderer.getPixelRatio(), sh: g.renderer.shadowMap.needsUpdate ? 1 : 0, calls: g.renderer.info.render.calls });
    let prev = snap();
    const tick = () => {
      const n = performance.now(), dt = n - last; last = n;
      const s = snap();
      if (W.cur && dt > 45 && W.up.length) { const c = {}; for (const geo of W.up.slice(0, 60)) { const k = owner(geo); c[k] = (c[k] || 0) + 1; } W.cur.ups = c; }
      W.up = [];
      if (W.cur) { W.cur.dt = dt; W.cur.d = { prog: s.prog - prev.prog, geo: s.geo - prev.geo, tex: s.tex - prev.tex, veh: s.veh - prev.veh, peds: s.peds - prev.peds, pr: s.pr, calls: s.calls }; W.frames.push(W.cur); }
      prev = s;
      W.cur = { at: Math.round(n) };
      if (W.frames.length < 100000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start');
  // drive: long straights, some turns, a handbrake, around the area
  const S = +secs * 1000, start = Date.now();
  await page.keyboard.down('KeyW');
  let k = 0;
  while (Date.now() - start < S) {
    const key = ['KeyA', 'KeyD'][k % 2];
    await sleep(2200);
    await page.keyboard.down(key); await sleep(k % 3 === 0 ? 700 : 350); await page.keyboard.up(key);
    if (k % 4 === 3) { await page.keyboard.down('Space'); await sleep(300); await page.keyboard.up('Space'); }
    k++;
  }
  await page.keyboard.up('KeyW');
  const { profile } = await cdp.send('Profiler.stop');
  const res = await page.evaluate(() => {
    const F = window.__hp.frames, g = window.__game;
    const dts = F.map((f) => f.dt).sort((a, b) => a - b);
    const avg = dts.reduce((a, b) => a + b, 0) / dts.length;
    const slow = F.filter((f) => f.dt > 45).map((f) => ({ at: f.at, dt: Math.round(f.dt), step: +(f.step || 0).toFixed(1), render: +(f.render || 0).toFixed(1), world: +(f.world || 0).toFixed(1), traffic: +(f.traffic || 0).toFixed(1), trees: +(f.trees || 0).toFixed(1), d: f.d, ups: f.ups }));
    const mean = (k) => +(F.reduce((a, f) => a + (f[k] || 0), 0) / F.length).toFixed(2);
    const fnMs = Object.entries(window.__hp.fn).map(([k, v]) => [k, +(v / F.length).toFixed(2)]).filter((x) => x[1] >= 0.08).sort((a, b) => b[1] - a[1]).slice(0, 40);
    return { fnMs, frames: F.length, fps: +(1000 / avg).toFixed(1), p50: +dts[Math.floor(dts.length * 0.5)].toFixed(1), p95: +dts[Math.floor(dts.length * 0.95)].toFixed(1), p99: +dts[Math.floor(dts.length * 0.99)].toFixed(1), worst: Math.round(dts[dts.length - 1]),
      over45: slow.length, over100: slow.filter((s) => s.dt > 100).length, meanStep: mean('step'), meanRender: mean('render'), slow: slow.slice(0, 40),
      info: { calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles, programs: g.renderer.info.programs.length, geos: g.renderer.info.memory.geometries, tex: g.renderer.info.memory.textures, veh: g.traffic.vehicles.length, peds: g.peds.length, pr: g.renderer.getPixelRatio() } };
  });
  // CPU profile: self time by function
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  profile.samples.forEach((id, i) => { const n = byId.get(id); const key = (n.callFrame.functionName || '(anon)') + ' ' + n.callFrame.url.split('/').pop() + ':' + n.callFrame.lineNumber; self.set(key, (self.get(key) || 0) + (profile.timeDeltas[i] || 0)); });
  const tot = [...self.values()].reduce((a, b) => a + b, 0);
  console.log('LOAD ms', loadMs);
  console.log(JSON.stringify({ ...res, slow: undefined, fnMs: undefined }, null, 0));
  console.log('MS PER FRAME (incl. callees)'); for (const [k, v] of res.fnMs) console.log(String(v).padStart(6), k);
  console.log('SLOW FRAMES'); for (const s of res.slow) console.log(JSON.stringify(s));
  console.log('PROFILE total ms', Math.round(tot / 1000));
  console.log([...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => (v / 1000).toFixed(0).padStart(6) + ' ms ' + k).join('\n'));
  if (errs.length) console.log('ERRORS', errs.slice(0, 8));
} finally { await browser.close(); server.close(); }
