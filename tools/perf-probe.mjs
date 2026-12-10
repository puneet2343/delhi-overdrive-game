// Headless perf probe: draw calls, triangles, lights, shadow casters, JS time per step at the start spot.
// Usage: node tools/perf-probe.mjs <outDir>
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out', mode = ''] = process.argv.slice(2);
const gpu = mode === 'gpu';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(4321);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 600000, args: gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--mute-audio'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  page.on('console', (m) => { const t = m.text(); if (/lod|model|warn/i.test(m.type() + t)) console.log('CONSOLE', m.type(), t.slice(0, 300)); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4321/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play');
  await new Promise((r) => setTimeout(r, 1500));
  if (gpu) {
    const f = await page.evaluate(async () => {
      const g = window.__game, gl = g.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const gpuName = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      // the game's own loop keeps running: count frames for 10 s, also time the slowest frames
      const win = []; let fr = 0; const t0 = performance.now();
      await new Promise((res) => { const tick = () => { fr++; const n = performance.now(); if (n - t0 > (win.length + 1) * 3000) { win.push(fr); fr = 0; } if (n - t0 < 30000) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
      window.__win = win.map((x) => +(x / 3).toFixed(1));
      const times = []; let last = performance.now();
      await new Promise((res) => { const end = last + 8000; const tick = () => { const n = performance.now(); times.push(n - last); last = n; if (n < end) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
      times.sort((a, b) => a - b);
      const avg = times.reduce((a, b) => a + b, 0) / times.length;
      return { warmupFpsEvery3s: window.__win, gpuName, fps: +(1000 / avg).toFixed(1), p95ms: +times[Math.floor(times.length * 0.95)].toFixed(1), worstMs: +times[times.length - 1].toFixed(1), pixelRatio: g.renderer.getPixelRatio(), size: [innerWidth, innerHeight] };
    });
    console.log('GPU', JSON.stringify(f));
    const hitches = await page.evaluate(async () => {
      const g = window.__game, out = [];
      let last = performance.now(), progs = g.renderer.info.programs.length, pr = g.renderer.getPixelRatio(), nv = g.traffic.vehicles.length, np = g.peds.length;
      const t0 = last;
      await new Promise((res) => { const tick = () => { const n = performance.now(); const dt = n - last; last = n;
        const p2 = g.renderer.info.programs.length, pr2 = g.renderer.getPixelRatio(), nv2 = g.traffic.vehicles.length, np2 = g.peds.length;
        if (dt > 60) out.push({ at: Math.round(n - t0), ms: Math.round(dt), newPrograms: p2 - progs, prChange: +(pr2 - pr).toFixed(2), vehChange: nv2 - nv, pedChange: np2 - np });
        progs = p2; pr = pr2; nv = nv2; np = np2;
        if (n - t0 < 25000) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
      return out;
    });
    console.log('HITCH', JSON.stringify(hitches));
    if (mode === 'gpu') {
      const cdp = await page.target().createCDPSession();
      await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
      await cdp.send('Profiler.start');
      await new Promise((r) => setTimeout(r, 15000));
      const { profile } = await cdp.send('Profiler.stop');
      const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      const self = new Map();
      const dts = profile.timeDeltas; 
      profile.samples.forEach((id, i) => { const n = byId.get(id); const k = (n.callFrame.functionName || '(anon)') + ' ' + n.callFrame.url.split('/').pop() + ':' + n.callFrame.lineNumber; self.set(k, (self.get(k) || 0) + (dts[i] || 0)); });
      const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
      const stacks = new Map();
      for (const n of profile.nodes) if (n.callFrame.functionName === 'toDataURL') { let id = n.id, st = []; for (let k = 0; k < 9 && id; k++) { const q = byId.get(id); st.push(q.callFrame.functionName + ':' + q.callFrame.lineNumber + ':' + q.callFrame.columnNumber); id = parent.get(id); } stacks.set(st.join(' < '), 1); }
      console.log('STACKS', [...stacks.keys()].join(String.fromCharCode(10)));
      const tot = [...self.values()].reduce((a, b) => a + b, 0);
      console.log('PROFILE total ms', Math.round(tot / 1000));
      console.log([...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => (v / 1000).toFixed(0).padStart(6) + ' ms ' + k).join(String.fromCharCode(10)));
    }
    const mats = await page.evaluate(() => {
      const g = window.__game, seen = new Set(), out = {};
      for (const v of g.traffic.vehicles) v.group.traverse((o) => { if (!o.isMesh && !o.isSprite) return; for (const m of (Array.isArray(o.material) ? o.material : [o.material])) { if (seen.has(m)) continue; seen.add(m);
        const k = v.model + ':' + m.type + (m.transmission ? ' TRANSMISSION' + m.transmission : '') + (m.clearcoat ? ' clearcoat' : '') + (m.transparent ? ' transp' : '') + (m.side === 2 ? ' 2side' : '') + (m.sheen ? ' sheen' : '') + (m.iridescence ? ' irid' : '') + (m.map ? ' map' + (m.map.image?.width || '') : '') + (m.normalMap ? ' nrm' : '');
        out[k] = (out[k] || 0) + 1; } });
      return Object.entries(out).filter(([k]) => /TRANSMISSION|Physical|clearcoat|sheen|irid|2048|4096/.test(k)).slice(0, 40);
    });
    console.log('MATS', JSON.stringify(mats));
    const ab = await page.evaluate(async () => {
      const g = window.__game;
      g.fpsWin.t = -1e9; g.renderer.setPixelRatio(0.75); g.resize?.();
      const fps = () => new Promise((res) => { let n = 0; const t0 = performance.now(); const tick = () => { n++; const t = performance.now(); if (t - t0 < 4000) requestAnimationFrame(tick); else res(+(n * 1000 / (t - t0)).toFixed(1)); }; requestAnimationFrame(tick); });
      const out = {};
      const vset = new Set(g.traffic.vehicles.map((v) => v.group));
      const hide = (pred) => { const hidden = []; g.scene.traverse((o) => { if ((o.isMesh || o.isInstancedMesh) && o.visible && pred(o)) { o.visible = false; hidden.push(o); } }); return () => hidden.forEach((o) => (o.visible = true)); };
      const inVeh = (o) => { let q = o; while (q) { if (vset.has(q)) return true; q = q.parent; } return false; };
      await fps(); out.base = await fps();
      g.renderer.shadowMap.enabled = false; g.scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => (m.needsUpdate = true)); });
      await fps(); out.noShadows = await fps();
      g.renderer.shadowMap.enabled = true; g.scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => (m.needsUpdate = true)); });
      await fps();
      let r = hide(inVeh); await fps(); out.noVehicles = await fps(); r();
      r = hide((o) => o.isInstancedMesh && /bark|leaf|acacia|tree/i.test(o.material?.name || '')); await fps(); out.noTrees = await fps(); r();
      r = hide((o) => (o.material?.transparent)); await fps(); out.noTransparent = await fps(); r();
      r = hide((o) => o.isSkinnedMesh); await fps(); out.noPeople = await fps(); r();
      g.renderer.setPixelRatio(0.5); await fps(); out.pr05 = await fps();
      g.renderer.setPixelRatio(1); await fps(); out.pr1 = await fps();
      return out;
    });
    console.log('AB', JSON.stringify(ab));
    process.exitCode = 0;
  } else {
  const r = await page.evaluate(() => {
    const g = window.__game; cancelAnimationFrame(g.raf); g.raf = 0; g.introT = -1;
    for (let i = 0; i < 60; i++) g.step(1 / 30);
    const T = (f, n = 30) => { const t = performance.now(); for (let i = 0; i < n; i++) f(); return +((performance.now() - t) / n).toFixed(2); };
    const prof = {};
    const wrap = (obj, name, label) => { const f = obj[name]; if (typeof f !== 'function') return; obj[name] = function (...a) { const t = performance.now(); const r = f.apply(this, a); prof[label] = (prof[label] || 0) + performance.now() - t; return r; }; };
    const proto = Object.getPrototypeOf(g);
    for (const n of ['updateDriving', 'updateOnFoot', 'vehicleExtras', 'updateCops', 'updatePeds', 'updateWeapons', 'updateCamera', 'updateAudio', 'hud', 'renderFrame']) wrap(g, n, n);
    wrap(g.traffic, 'update', 'traffic'); wrap(g.police, 'update', 'police'); wrap(g.world, 'update', 'world');
    const VP = window.__dbg.Vehicle.prototype;
    for (const n of ['sync', 'drive', 'suspension', 'updateLamps', 'updateDoors']) wrap(VP, n, 'veh.' + n);
    const stepMs = T(() => g.step(1 / 60));
    for (const k in prof) prof[k] = +(prof[k] / 30).toFixed(2);
    window.__prof = prof;
    g.renderer.info.autoReset = false; g.renderer.info.reset();
    g.renderer.render(g.scene, g.camera);
    const info = { calls: g.renderer.info.render.calls, tris: g.renderer.info.render.triangles, geos: g.renderer.info.memory.geometries, tex: g.renderer.info.memory.textures, programs: g.renderer.info.programs?.length };
    g.renderer.info.autoReset = true;
    // per top-level group: visible meshes, triangles, transparent
    const groups = {};
    let lights = [], shadowCasters = 0, transparent = 0, meshes = 0;
    const camPos = g.camera.position;
    for (const top of g.scene.children) {
      const key = top.name || top.type + (top.userData?.name ? ':' + top.userData.name : '');
      let c = 0, t = 0;
      top.traverseVisible((o) => {
        if (o.isLight) lights.push(o.type + (o.castShadow ? '(shadow ' + o.shadow.mapSize.x + ')' : '') + ' i=' + (o.intensity ?? 0).toFixed?.(1));
        if (!o.isMesh && !o.isInstancedMesh && !o.isSprite) return;
        c++; meshes++;
        const idx = o.geometry?.index ? o.geometry.index.count : (o.geometry?.attributes.position?.count ?? 0);
        t += (idx / 3) * (o.isInstancedMesh ? o.count : 1);
        if (o.castShadow) shadowCasters++;
        const ms = Array.isArray(o.material) ? o.material : [o.material];
        if (ms.some((m) => m?.transparent)) transparent++;
      });
      const k = key.slice(0, 30);
      groups[k] = groups[k] || { n: 0, meshes: 0, tris: 0 };
      groups[k].n++; groups[k].meshes += c; groups[k].tris += Math.round(t);
    }
    const cat = {};
    const vset = new Map(g.traffic.vehicles.map((v) => [v.group, v]));
    for (const top of g.scene.children) {
      const v = vset.get(top);
      const k = v ? 'veh:' + (v.model || v.type) : (top.name || top.type);
      let c = 0, t = 0;
      top.traverseVisible((o) => { if (!o.isMesh) return; c++; const idx = o.geometry?.index ? o.geometry.index.count : (o.geometry?.attributes.position?.count ?? 0); t += (idx / 3) * (o.isInstancedMesh ? o.count : 1); });
      cat[k] = cat[k] || [0, 0, 0]; cat[k][0]++; cat[k][1] += c; cat[k][2] += Math.round(t / 1000);
    }
    const byCat = Object.entries(cat).sort((a, b) => b[1][2] - a[1][2]).slice(0, 25).map(([k, v]) => `${k} x${v[0]} meshes ${v[1]} ktris ${v[2]}`);
    const vd = g.traffic.vehicles.map((v) => Math.round(Math.hypot(v.x - g.camera.position.x, v.z - g.camera.position.z))).sort((a, b) => a - b);
    // biggest single visible meshes (not vehicles)
    const big = [];
    for (const top of g.scene.children) { if (vset.has(top)) continue; top.traverseVisible((o) => { if (!o.isMesh && !o.isInstancedMesh) return; const idx = o.geometry?.index ? o.geometry.index.count : (o.geometry?.attributes.position?.count ?? 0); const t = (idx / 3) * (o.isInstancedMesh ? o.count : 1); let n = o.name || ''; let q = o; while (!n && q.parent) { q = q.parent; n = q.name; } big.push([Math.round(t / 1000), (n || o.type) + (o.isInstancedMesh ? ' inst' + o.count : '') + (o.castShadow ? ' S' : '') + ' ' + (o.material?.name || o.material?.type || '')]); }); }
    big.sort((a, b) => b[0] - a[0]);
    const nearV = g.traffic.vehicles.filter((v) => v.group.visible).map((v) => { let t = 0; v.group.traverseVisible((o) => { if (o.isMesh) t += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; }); return v.model + ' ' + Math.round(Math.hypot(v.x - g.camera.position.x, v.z - g.camera.position.z)) + 'm ' + Math.round(t / 1000) + 'k'; });
    return { big: big.slice(0, 25).map((b) => b[0] + 'k ' + b[1]), nearV, stepMs, prof: window.__prof, info, byCat, vd, target: g.traffic.target };
    const top = Object.entries(groups).sort((a, b) => b[1].tris - a[1].tris).slice(0, 15);
    const sh = g.renderer.shadowMap;
    return { stepMs, info, meshes, transparent, shadowCasters, lights, shadowMap: sh.enabled + ' ' + sh.type, pixelRatio: g.renderer.getPixelRatio(), vehicles: g.traffic.vehicles.length, peds: g.peds?.list?.length ?? g.peds?.length, top };
  });
  console.log(JSON.stringify(r, null, 1));
  }
} finally { await browser.close(); server.close(); }
