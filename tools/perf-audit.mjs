// Performance audit on the real GPU (hidden Chrome, nothing on screen). Runs realistic scenes and reports, per scene:
// FPS, frame-time percentiles + hitches, JS step time split by system, render-submit time, GPU time (timer query),
// draw calls (main pass vs shadow pass), triangles, visible objects, JS heap, texture/geometry memory, programs,
// CPU busy share (CDP Performance metrics), and load / shader-compile timings.
// Usage: node tools/perf-audit.mjs <outDir> [scenes=stand,walk,drive,chase,combat] [secsPerScene=12] [w=1280] [h=720] [vsync=0] [port=4370]
// e.g.   node tools/perf-audit.mjs out stand,drive 10 1920 1080
//        node tools/perf-audit.mjs out soak 900          (15-minute mixed session: heap / memory growth only)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out', sceneArg = 'stand,walk,drive,chase,combat', secsArg = '12', vw = '1280', vh = '720', vsync = '0', port = '4370'] = process.argv.slice(2);
const scenes = sceneArg.split(',');
const SECS = +secsArg;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.ktx2': 'image/ktx2' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(+port);
const flags = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--mute-audio', '--enable-precise-memory-info', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'];
if (vsync !== '1') flags.push('--disable-gpu-vsync', '--disable-frame-rate-limit');
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 1800000, args: flags });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
  await page.setViewport({ width: +vw, height: +vh });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Performance.enable');
  const t0 = Date.now();
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' });
  const htmlMs = Date.now() - t0;
  await page.waitForSelector('#play', { timeout: 300000 });
  const readyMs = Date.now() - t0;
  const net = await page.evaluate(() => {
    const es = performance.getEntriesByType('resource');
    const by = {}; let bytes = 0;
    for (const e of es) { const ext = (e.name.split('?')[0].match(/\.(\w+)$/) || [, 'other'])[1]; by[ext] = by[ext] || { n: 0, kb: 0 }; by[ext].n++; by[ext].kb += Math.round((e.encodedBodySize || e.transferSize || 0) / 1024); bytes += e.encodedBodySize || 0; }
    const slow = es.filter((e) => e.duration > 300).map((e) => [e.name.split('/').slice(-2).join('/'), Math.round(e.duration), Math.round((e.encodedBodySize || 0) / 1024) + 'kB']).sort((a, b) => b[1] - a[1]).slice(0, 12);
    return { files: es.length, mb: +(bytes / 1048576).toFixed(1), by, slow };
  });
  await page.click('#play');
  await sleep(2500);
  // ---- instrumentation (once)
  await page.evaluate(() => {
    const g = window.__game; g.introT = -1;
    const R = g.renderer, gl = R.getContext();
    const A = window.__au = { on: false, frames: [], cur: null, fn: {}, gpu: [], gpuExt: null };
    const now = () => performance.now();
    const wrapT = (obj, name, key) => { const f = obj?.[name]; if (typeof f !== 'function') return; obj[name] = function (...a) { const t = now(); const r = f.apply(this, a); if (A.cur) A.cur[key] = (A.cur[key] || 0) + now() - t; return r; }; };
    // per system: total over the scene, and this frame's time (kept for slow frames)
    A.sys = {};
    const wrapF = (obj, name, key) => { const f = obj?.[name]; if (typeof f !== 'function') return; obj[name] = function (...a) { const t = now(); const r = f.apply(this, a); const dt = now() - t; if (A.on) { A.fn[key] = (A.fn[key] || 0) + dt; A.sys[key] = (A.sys[key] || 0) + dt; } return r; }; };
    // bytes sent to the graphics chip this frame (texture uploads and updates, buffers)
    A.gpuUp = { tex: 0, texN: 0, buf: 0, bufN: 0, big: [] };
    { const glc = g.renderer.getContext();
      const sz = (a) => { for (const x of a) { if (x && typeof x === 'object') { if (x.byteLength !== undefined) return x.byteLength; if (x.width && x.height) return x.width * x.height * 4; } } return 0; };
      for (const fn of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'compressedTexImage2D', 'texStorage2D']) { const f = glc[fn].bind(glc); glc[fn] = (...a) => { if (A.on) { const b = sz(a); A.gpuUp.tex += b; A.gpuUp.texN++; if (b > 256 * 1024) A.gpuUp.big.push(fn + ' ' + Math.round(b / 1024) + 'kB'); } return f(...a); }; }
      for (const fn of ['bufferData', 'bufferSubData']) { const f = glc[fn].bind(glc); glc[fn] = (...a) => { if (A.on) { const b = sz(a); A.gpuUp.buf += b; A.gpuUp.bufN++; if (b > 512 * 1024) A.gpuUp.big.push(fn + ' ' + Math.round(b / 1024) + 'kB'); } return f(...a); }; } }
    wrapT(g, 'step', 'step'); wrapT(g, 'renderFrame', 'render');
    // systems inside step (inclusive times)
    for (const n of ['updateDriving', 'updateOnFoot', 'updateBoarding', 'updateCops', 'updatePeds', 'updateWeapons', 'updateCamera', 'updateAudio', 'hud', 'vehicleExtras', 'vehicleCollisions', 'updateWheel', 'vehicleVsProps', 'crashFx', 'keepOutOfCars']) wrapF(g, n, 'game.' + n);
    for (const [o, nm] of [[g.traffic, 'traffic.update'], [g.police, 'police.update'], [g.world, 'world.update'], [g.duties, 'duties.update'], [g.assembly, 'assembly.update'], [g.convoy, 'convoy.update'], [g.precinct, 'precinct.update'], [g.props, 'props.update'], [g.nearTrees, 'nearTrees.update'], [g.flag, 'flag.update'], [g.effects, 'fx.update'], [g.skids, 'skids.update'], [g.world?.estate, 'estate.update']]) wrapF(o, 'update', nm);
    const VP = window.__dbg.Vehicle.prototype;
    for (const n of ['sync', 'drive', 'fly', 'collideWorld', 'updateLamps', 'updateDoors', 'updateSeat', 'suspension', 'vertical']) wrapF(VP, n, 'veh.' + n);
    if (g.peds[0]) { const PP = Object.getPrototypeOf(g.peds[0]); for (const n of ['update', 'sync']) wrapF(PP, n, 'ped.' + n);
      const HP = Object.getPrototypeOf(g.peds[0].human); for (const n of ['update', 'animate', 'tick']) wrapF(HP, n, 'human.' + n); }
    wrapF(g.scene, 'updateMatrixWorld', 'three.updateMatrixWorld');
    // shadow pass vs main pass draw calls
    const sm = R.shadowMap, smr = sm.render.bind(sm);
    sm.render = function (...a) { const c0 = R.info.render.calls, t = now(); smr(...a); if (A.cur) { A.cur.shCalls = (A.cur.shCalls || 0) + R.info.render.calls - c0; A.cur.shMs = (A.cur.shMs || 0) + now() - t; } };
    // GPU time of each frame (EXT_disjoint_timer_query_webgl2)
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); A.gpuExt = !!ext;
    const pending = [];
    const rr = R.render.bind(R);
    R.render = function (s, c) {
      let q = null; if (ext && A.on && !pending.length) { q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); }
      rr(s, c);
      if (q) { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(q); }
      if (A.cur) { A.cur.calls = R.info.render.calls; A.cur.tris = R.info.render.triangles; }
      for (let i = pending.length - 1; i >= 0; i--) { const p = pending[i]; if (gl.getQueryParameter(p, gl.QUERY_RESULT_AVAILABLE)) { if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) A.gpu.push(gl.getQueryParameter(p, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(p); pending.splice(i, 1); } }
    };
    // the slowest single draw of each frame (a stall inside one draw = a driver-side shader variant / upload)
    { const rbd = R.renderBufferDirect.bind(R), sm2 = R.shadowMap; let inShadow = false; const smr2 = sm2.render.bind(sm2);
      sm2.render = (...a) => { inShadow = true; try { smr2(...a); } finally { inShadow = false; } };
      R.renderBufferDirect = (cam, sc, geo, mat, obj, grp) => { const t = now(); rbd(cam, sc, geo, mat, obj, grp); const d = now() - t; if (A.cur && d > (A.cur.maxDraw?.ms ?? 2)) { const path = []; for (let o = obj; o && path.length < 3; o = o.parent) path.push(o.name || o.type); const veh = g.traffic.vehicles.find((v) => { let q = obj; while (q) { if (q === v.group) return true; q = q.parent; } return false; }); A.cur.maxDraw = { ms: +d.toFixed(1), pass: inShadow ? 'shadow' : 'main', what: (veh ? 'veh:' + veh.model + ' ' : '') + path.join('<'), mat: mat.type + (mat.name ? ':' + mat.name : ''), verts: geo.attributes.position?.count ?? 0, first: !A.seen.has(mat.uuid + '|' + geo.uuid + (inShadow ? 's' : '')) }; } A.seen.add(mat.uuid + '|' + geo.uuid + (inShadow ? 's' : '')); }; }
    A.seen = new Set();
    let last = now();
    const snap = () => [R.info.programs.length, R.info.memory.geometries, R.info.memory.textures, g.traffic.vehicles.length, g.peds.length];
    let prev = snap();
    // what reached the graphics chip for the first time this frame (three.js adds a 'dispose' listener on upload)
    A.up = [];
    const BG = window.__THREE.BufferGeometry.prototype, ael = BG.addEventListener;
    BG.addEventListener = function (t, f) { if (t === 'dispose' && A.on) A.up.push(this); return ael.call(this, t, f); };
    const TX = window.__THREE.Texture.prototype, tael = TX.addEventListener;
    TX.addEventListener = function (t, f) { if (t === 'dispose' && A.on) A.up.push(this); return tael.call(this, t, f); };
    const owner = (x) => { if (x.isTexture) return 'tex ' + (x.image?.width || '?') + 'x' + (x.image?.height || '?') + ' ' + (x.name || (x.image?.src || '').split('/').pop() || x.image?.constructor?.name || ''); let hit = null; g.scene.traverse((o) => { if (!hit && o.geometry === x) hit = o; }); if (!hit) return 'geo(gone) n' + (x.attributes.position?.count ?? 0); const v = g.traffic.vehicles.find((v) => { let p = hit; while (p) { if (p === v.group) return true; p = p.parent; } return false; }); const path = []; for (let o = hit; o && o !== g.scene && path.length < 4; o = o.parent) path.push(o.userData?.lod ? 'LOD' : (o.name || o.type)); return (v ? 'veh:' + v.model + ' ' : '') + path.join('<') + ' n' + (x.attributes.position?.count ?? 0); };
    const tick = () => { const n = now(); const s = snap(); if (A.cur && A.on) { A.cur.dt = n - last; if (A.cur.dt > 50) { A.cur.d = s.map((v, i) => v - prev[i]); if (A.up.length) { const c = {}; for (const x of A.up.slice(0, 40)) { const k = owner(x); c[k] = (c[k] || 0) + 1; } A.cur.ups = c; } A.cur.sysTop = Object.entries(A.sys).filter((x) => x[1] > 3).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => k + ' ' + v.toFixed(0)); const u = A.gpuUp; A.cur.gpuUpload = 'tex ' + Math.round(u.tex / 1024) + 'kB/' + u.texN + ' buf ' + Math.round(u.buf / 1024) + 'kB/' + u.bufN + (u.big.length ? ' BIG ' + u.big.slice(0, 4).join(',') : ''); } A.cur.upKB = Math.round((A.gpuUp.tex + A.gpuUp.buf) / 1024); A.frames.push(A.cur); } prev = s; A.up = []; A.sys = {}; A.gpuUp = { tex: 0, texN: 0, buf: 0, bufN: 0, big: [] }; last = n; A.cur = { }; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    // where the scene's memory is (estimates: bytes of geometry attributes + texture pixels)
    window.__mem = () => {
      const geos = new Set(), texs = new Set(); let objs = 0, vis = 0, meshes = 0, inst = 0, skinned = 0, lights = 0, shadowCasters = 0, transparent = 0;
      g.scene.traverse((o) => { objs++; if (o.isLight) lights++; if (!o.isMesh && !o.isSprite && !o.isPoints && !o.isLine) return; meshes++; if (o.isInstancedMesh) inst++; if (o.isSkinnedMesh) skinned++; if (o.castShadow) shadowCasters++;
        if (o.geometry) geos.add(o.geometry);
        for (const m of (Array.isArray(o.material) ? o.material : [o.material])) { if (!m) continue; if (m.transparent) transparent++; for (const k in m) { const v = m[k]; if (v && v.isTexture) texs.add(v); } } });
      g.scene.traverseVisible(() => vis++);
      let gb = 0; for (const geo of geos) { for (const k in geo.attributes) gb += geo.attributes[k].array.byteLength; if (geo.index) gb += geo.index.array.byteLength; }
      let tb = 0; const bigT = [];
      for (const t of texs) { const im = t.image; const w = im?.width || (Array.isArray(im) ? im[0]?.width : 0) || 0, h = im?.height || (Array.isArray(im) ? im[0]?.height : 0) || 0; const faces = t.isCubeTexture ? 6 : 1; const bpp = t.type === 1016 || t.type === 1015 ? 8 : 4; const b = w * h * bpp * faces * (t.generateMipmaps !== false ? 1.33 : 1); tb += b; bigT.push([Math.round(b / 1024), w + 'x' + h, t.name || (im?.src || '').split('/').pop() || '']); }
      bigT.sort((a, b) => b[0] - a[0]);
      const pm = performance.memory || {};
      return { objs, visible: vis, meshes, inst, skinned, lights, shadowCasters, transparent, geometriesMB: +(gb / 1048576).toFixed(1), texturesMB: +(tb / 1048576).toFixed(1), texCount: texs.size, geoCount: geos.size, bigTex: bigT.slice(0, 8).map((x) => x[0] + 'kB ' + x[1] + ' ' + x[2]),
        heapMB: +((pm.usedJSHeapSize || 0) / 1048576).toFixed(1), heapLimitMB: Math.round((pm.jsHeapSizeLimit || 0) / 1048576), info: { geos: R.info.memory.geometries, tex: R.info.memory.textures, programs: R.info.programs.length }, pr: R.getPixelRatio(),
        veh: g.traffic.vehicles.length, vehVisible: g.traffic.vehicles.filter((v) => v.group.visible).length, peds: g.peds.length, pedsVisible: g.peds.filter((p) => p.human.group.visible).length, stars: g.police.stars, chasers: g.police.chasers.length, at: [Math.round(g.player.x), Math.round(g.player.z)], inCar: g.player.vehicle?.model ?? null, stars2: 0 };
    };
  });
  const startInfo = await page.evaluate(() => ({ gpu: window.__game.gpu, lowGpu: window.__game.lowGpu, gpuTimer: window.__au.gpuExt, shadowMap: window.__game.sun.shadow.mapSize.x, ...window.__mem() }));
  console.log(JSON.stringify({ htmlMs, readyMs, net }));
  console.log('START', JSON.stringify(startInfo));

  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const measure = async (name, secs, drive) => {
    await page.evaluate(() => { const A = window.__au; A.frames = []; A.fn = {}; A.gpu = []; A.on = true; });
    const m0 = await metrics(), w0 = Date.now();
    // PROF=1: CPU profile of the scene, own time by function (build with NOMIN=1 for readable names)
    if (process.env.PROF) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
    const pos0 = await page.evaluate(() => { const p = window.__game.player; return [p.x, p.z]; });
    await drive(secs * 1000);
    console.log('MOVED ' + JSON.stringify(await page.evaluate((a) => { const g = window.__game, p = g.player; return { routePt: window.__ri ?? null, routeLen: window.__route?.length ?? null, metres: Math.round(Math.hypot(p.x - a[0], p.z - a[1])), inCar: p.vehicle?.model ?? null, kmh: p.vehicle ? Math.round(Math.abs(p.vehicle.speed) * 3.6) : 0, boarding: !!g.boarding }; }, pos0)));
    if (process.env.PROF) {
      const { profile } = await cdp.send('Profiler.stop');
      const byId = new Map(profile.nodes.map((n) => [n.id, n])), self = new Map(), total = new Map(), parent = new Map();
      for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
      const nm = (n) => (n.callFrame.functionName || '(anon)') + ' ' + n.callFrame.url.split('/').pop() + ':' + n.callFrame.lineNumber;
      profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i] || 0, k = nm(byId.get(id)); self.set(k, (self.get(k) || 0) + dt); const seen = new Set(); for (let q = id; q; q = parent.get(q)) { const kk = nm(byId.get(q)); if (seen.has(kk)) continue; seen.add(kk); total.set(kk, (total.get(kk) || 0) + dt); } });
      const tot = [...self.values()].reduce((a, b) => a + b, 0), fr = Math.max(1, await page.evaluate(() => window.__au.frames.length));
      const show = (m, n) => [...m.entries()].filter(([k]) => !/^\((idle|program|garbage collector|root)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => '  ' + (v / 1000 / fr).toFixed(2).padStart(6) + ' ms/frame ' + k).join('\n');
      console.log('PROFILE ' + name + ' (' + fr + ' frames) SELF:\n' + show(self, 30) + '\nPROFILE INCLUSIVE:\n' + show(total, 45));
    }
    const m1 = await metrics(), wall = (Date.now() - w0) / 1000;
    const r = await page.evaluate(() => {
      const A = window.__au; A.on = false;
      const F = A.frames.filter((f) => f.dt > 0), n = F.length;
      const dts = F.map((f) => f.dt).sort((a, b) => a - b), pc = (q) => +dts[Math.min(n - 1, Math.floor(n * q))].toFixed(1);
      const mean = (k) => +(F.reduce((a, f) => a + (f[k] || 0), 0) / n).toFixed(2);
      const avg = dts.reduce((a, b) => a + b, 0) / n;
      const sd = Math.sqrt(dts.reduce((a, b) => a + (b - avg) ** 2, 0) / n);
      const gpu = A.gpu.slice().sort((a, b) => a - b);
      const fn = Object.entries(A.fn).map(([k, v]) => [k, +(v / n).toFixed(2)]).filter((x) => x[1] >= 0.05).sort((a, b) => b[1] - a[1]);
      const slow = F.filter((f) => f.dt > 50).slice(0, 12).map((f) => ({ dt: Math.round(f.dt), step: +((f.step || 0) - (f.render || 0)).toFixed(1), render: +(f.render || 0).toFixed(1), d_prog_geo_tex_veh_ped: f.d, sys: f.sysTop, up: f.gpuUpload, slowDraw: f.maxDraw, ups: f.ups }));
      return { frames: n, fps: +(1000 / avg).toFixed(1), p50: pc(0.5), p95: pc(0.95), p99: pc(0.99), worst: Math.round(dts[n - 1]), sdMs: +sd.toFixed(1), over33: F.filter((f) => f.dt > 33.4).length, over50: F.filter((f) => f.dt > 50).length,
        stepJs: +(mean('step') - mean('render')).toFixed(2), renderJs: mean('render'), shadowJs: mean('shMs'), gpuMs: gpu.length ? { p50: +gpu[Math.floor(gpu.length / 2)].toFixed(2), p95: +gpu[Math.floor(gpu.length * 0.95)].toFixed(2), n: gpu.length } : null,
        uploadKBperFrame: mean('upKB'), calls: Math.round(mean('calls')), shadowCalls: Math.round(mean('shCalls')), tris: Math.round(mean('tris')), fn, slow, mem: window.__mem() };
    });
    const busy = (k) => +(((m1[k] || 0) - (m0[k] || 0)) / wall * 100).toFixed(0);
    r.cpu = { taskPct: busy('TaskDuration'), scriptPct: busy('ScriptDuration'), layoutPct: busy('LayoutDuration') + busy('RecalcStyleDuration'), gcMajor: (m1.MajorGCs ?? 0) - (m0.MajorGCs ?? 0), gcMinor: (m1.MinorGCs ?? 0) - (m0.MinorGCs ?? 0) };
    console.log(`\n=== ${name} (${secs}s, ${vw}x${vh}) ===`);
    const { fn, slow, mem, ...head } = r;
    console.log(JSON.stringify(head));
    console.log('MEM', JSON.stringify(mem));
    console.log('SYSTEMS ms/frame (inclusive):', fn.map(([k, v]) => `${k}=${v}`).join('  '));
    if (slow.length) { console.log('SLOW frames:'); for (const x of slow) console.log('  ' + JSON.stringify(x)); }
    return r;
  };
  const key = async (k, ms) => { await page.keyboard.down(k); await sleep(ms); await page.keyboard.up(k); };
  const results = {};
  for (const sc of scenes) {
    if (sc === 'stand') {
      results.stand = await measure('stand: on foot at the start, camera still', SECS, (ms) => sleep(ms));
    } else if (sc === 'walk') {
      results.walk = await measure('walk: on foot along the street, turning', SECS, async (ms) => {
        const end = Date.now() + ms; await page.keyboard.down('KeyW'); let i = 0;
        while (Date.now() < end) { await sleep(1800); await page.mouse.move(640 + (i++ % 2 ? 160 : -160), 360); } await page.keyboard.up('KeyW');
      });
    } else if (sc === 'drive' || sc === 'chase') {
      await page.evaluate(() => { const g = window.__game, pl = g.player; if (pl.vehicle) return; const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead && !v.keep); cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z)); g.enterVehicle(cars[0]); });
      await sleep(800);
      if (sc === 'chase') await page.evaluate(() => { const g = window.__game; g.police.addStar(3); g.police.respondT = 1; });
      if (sc === 'chase') await sleep(6000);
      results[sc] = await measure(sc === 'drive' ? 'drive: car through traffic, junctions, turns' : 'chase: 3 stars, police cars pursuing', SECS, async (ms) => {
        // autopilot along a real road route (so the frames measured are real driving through traffic and
        // junctions, not a car pinned against a wall): steer at the route point ~14 m ahead, brake for sharp turns
        await page.evaluate(() => { const g = window.__game, pl = g.player, v = pl.vehicle ?? pl;
          const far = g.world.nodes.filter((n) => { const d = Math.hypot(n.x - v.x, n.z - v.z); return d > 500 && d < 900; });
          const pts = [];
          for (let k = 0; k < 6 && pts.length < 10; k++) { const n = far[Math.floor(Math.random() * far.length)]; const r = g.police.route(v.x, v.z, n.x, n.z, true); if (r.length > pts.length) pts.splice(0, pts.length, ...r); }
          // start on the route itself, facing along it (the parked test car stands against a kerb)
          const car = pl.vehicle;
          if (car && pts.length > 3) { car.x = pts[1].x; car.z = pts[1].z; car.h = Math.atan2(pts[2].z - pts[1].z, pts[2].x - pts[1].x); car.speed = 0; if ('vx' in car) { car.vx = 0; car.vz = 0; } car.w = 0; pl.x = car.x; pl.z = car.z; }
          window.__route = pts; window.__ri = 2; });
        const end = Date.now() + ms; const held = new Set();
        const hold = async (k, on) => { if (on && !held.has(k)) { held.add(k); await page.keyboard.down(k); } else if (!on && held.has(k)) { held.delete(k); await page.keyboard.up(k); } };
        while (Date.now() < end) {
          const c = await page.evaluate(() => { const g = window.__game, v = g.player.vehicle; const R = window.__route; if (!v || !R.length) return null;
            while (window.__ri < R.length - 1 && Math.hypot(R[window.__ri].x - v.x, R[window.__ri].z - v.z) < 14) window.__ri++;
            if (window.__ri >= R.length - 1) { const n = g.world.nodes.filter((q) => Math.hypot(q.x - v.x, q.z - v.z) > 500)[0]; const r = n ? g.police.route(v.x, v.z, n.x, n.z, true) : []; if (r.length) { window.__route = r; window.__ri = 0; } }
            const t = window.__route[window.__ri]; let d = Math.atan2(t.z - v.z, t.x - v.x) - v.h; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
            return { d, kmh: Math.abs(v.speed) * 3.6, stuck: v.stuckT ?? 0 }; });
          if (!c) { await hold('KeyW', true); await sleep(200); continue; }
          const turn = Math.abs(c.d) > 0.08;
          // the game's own heading convention: try the sign that turns towards the point
          await hold(c.d > 0 ? 'KeyD' : 'KeyA', turn); await hold(c.d > 0 ? 'KeyA' : 'KeyD', false);
          await hold('KeyW', !(Math.abs(c.d) > 0.7 && c.kmh > 30)); await hold('KeyS', Math.abs(c.d) > 0.9 && c.kmh > 35);
          await sleep(60);
        }
        for (const k of [...held]) await hold(k, false);
      });
    } else if (sc === 'combat') {
      await page.evaluate(() => { const g = window.__game, pl = g.player; if (pl.vehicle) g.exitVehicle?.(); });
      await sleep(3500);
      await page.evaluate(() => { const g = window.__game; g.police.addStar(3); g.police.respondT = 1; g.arsenal.select?.('ak', true); });
      await sleep(8000);
      results.combat = await measure('combat: on foot, rifle, police shooting', SECS, async (ms) => {
        const end = Date.now() + ms; let i = 0;
        while (Date.now() < end) { await page.mouse.down({ button: 'right' }); await page.mouse.down(); await sleep(500); await page.mouse.up(); await page.mouse.up({ button: 'right' }); await page.mouse.move(640 + (i++ % 2 ? 220 : -220), 360); await sleep(700); }
      });
    } else if (sc === 'soak') {
      // long mixed session: drive / walk / shoot in turns, heap + objects every 30 s
      console.log('\n=== soak (mixed session, memory growth) ===');
      const end = Date.now() + SECS * 1000; let lap = 0;
      const sample = async () => { const m = await page.evaluate(() => { const A = window.__au, F = A.frames; const n = F.length || 1; const avg = F.reduce((a, f) => a + f.dt, 0) / n; const r = { fps: +(1000 / avg).toFixed(1), over50: F.filter((f) => f.dt > 50).length, ...window.__mem() }; A.frames = []; return r; }); console.log(Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify({ fps: m.fps, over50: m.over50, heapMB: m.heapMB, geoMB: m.geometriesMB, texMB: m.texturesMB, objs: m.objs, geos: m.info.geos, tex: m.info.tex, programs: m.info.programs, veh: m.veh, peds: m.peds, at: m.at, inCar: m.inCar, stars: m.stars })); };
      await page.evaluate(() => { const A = window.__au; A.frames = []; A.on = true; });
      while (Date.now() < end) {
        if (lap % 3 === 0) await page.evaluate(() => { const g = window.__game, pl = g.player; if (pl.vehicle) return; const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead && !v.keep); cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z)); if (cars[0]) g.enterVehicle(cars[0]); });
        if (lap % 3 === 2) await page.evaluate(() => { const g = window.__game; if (g.player.vehicle) g.exitVehicle?.(); });
        const lapEnd = Date.now() + 30000; await page.keyboard.down('KeyW'); let i = 0;
        while (Date.now() < lapEnd) { await sleep(1800); await key(i % 2 ? 'KeyA' : 'KeyD', 400); if (lap % 3 === 2 && i % 2) { await page.mouse.down(); await sleep(300); await page.mouse.up(); } i++; }
        await page.keyboard.up('KeyW');
        await page.evaluate(() => { const g = window.__game; if (g.playerHp < 50) g.playerHp = 100; if (g.police.stars > 2) g.police.clear(); });
        await sample(); lap++;
      }
      await page.evaluate(() => { window.__au.on = false; });
    }
  }
  console.log('\nERRORS', errs.length, JSON.stringify(errs.slice(0, 6)));
} finally { await browser.close(); server.close(); }
