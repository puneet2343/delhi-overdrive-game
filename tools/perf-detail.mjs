// Where do the triangles, draw calls, shadow casters and texture memory come from? (real GPU, hidden Chrome)
// Usage: node tools/perf-detail.mjs <outDir> [mode: start|drive] [port=4371]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out', mode = 'start', port = '4371'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.ktx2': 'image/ktx2' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(+port);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--enable-precise-memory-info'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play');
  await sleep(4000);
  if (mode === 'drive') {
    await page.evaluate(() => { const g = window.__game, pl = g.player; const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead && !v.keep); cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z)); g.enterVehicle(cars[0]); });
    await page.keyboard.down('KeyW'); await sleep(9000); await page.keyboard.up('KeyW');
  }
  const r = await page.evaluate(() => {
    const g = window.__game, R = g.renderer, THREE = window.__THREE;
    cancelAnimationFrame(g.raf);
    const vmap = new Map(g.traffic.vehicles.map((v) => [v.group, v]));
    const pset = new Set(g.peds.map((p) => p.human.group)); if (g.player?.human) pset.add(g.player.human.group);
    // label for an object: vehicle model / ped / first named ancestor under the scene
    const label = (o) => { let q = o, named = ''; while (q && q.parent && q.parent !== g.scene) { if (!named && q.name) named = q.name; q = q.parent; } if (vmap.has(q)) return 'veh:' + (vmap.get(q).model || vmap.get(q).type); if (pset.has(q)) return 'person'; const ti = g.scene.children.indexOf(q); const mn = (Array.isArray(o.material) ? o.material[0] : o.material); return (q?.name || q?.type || '?') + '#' + ti + (named && named !== q?.name ? '/' + named.slice(0, 18) : '') + ' <' + (mn?.name || mn?.type || '').slice(0, 16) + (mn?.map ? ' tex' : '') + (o.isInstancedMesh ? ' inst' + o.count : '') + '>'; };
    const top = (o) => { let q = o; while (q && q.parent && q.parent !== g.scene) q = q.parent; return q; };
    // what is actually drawn: hook the renderer's per-object draw
    const tally = { main: {}, shadow: {} }; let pass = 'main';
    const tri = (geo, obj) => { const n = geo.index ? geo.index.count : geo.attributes.position.count; return (n / 3) * (obj.isInstancedMesh ? obj.count : 1); };
    const orig = R.renderBufferDirect.bind(R);
    R.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
      const k = label(object).slice(0, 44); const t = tally[pass]; if (pass === 'main') { const path = []; for (let q = object; q && q !== g.scene; q = q.parent) path.push((q.name || q.type).slice(0, 14) + '[' + (q.parent ? q.parent.children.indexOf(q) : '') + ']'); (window.__big ||= []).push([Math.round(tri(geometry, object) / 1000), path.slice(0, 4).join('<'), (material.name || material.type).slice(0, 18) + (material.transparent ? ' T' : '')]); } t[k] = t[k] || { calls: 0, ktri: 0 }; t[k].calls++; t[k].ktri += tri(geometry, object) / 1000;
      return orig(camera, scene, geometry, material, object, group);
    };
    const sm = R.shadowMap, smr = sm.render.bind(sm);
    sm.render = function (...a) { pass = 'shadow'; smr(...a); pass = 'main'; };
    sm.needsUpdate = true;
    // count WebGL calls of one frame, and time them
    const gl = R.getContext(), cnt = {}, tms = {}; const saved = {};
    for (const k of Object.keys(Object.getPrototypeOf(gl))) { let f; try { f = gl[k]; } catch { continue; } if (typeof f !== 'function') continue; saved[k] = f; gl[k] = function (...a) { const t = performance.now(); const r = f.apply(gl, a); cnt[k] = (cnt[k] || 0) + 1; tms[k] = (tms[k] || 0) + performance.now() - t; return r; }; }
    const tf = performance.now();
    g.renderFrame(0);
    window.__glFrameMs = performance.now() - tf;
    for (const k in saved) gl[k] = saved[k];
    window.__gl = Object.entries(cnt).map(([k, n]) => [k, n, +tms[k].toFixed(2)]).sort((a, b) => b[2] - a[2]).slice(0, 25);
    g.renderFrame(0);
    R.renderBufferDirect = orig; sm.render = smr;
    const big = (window.__big || []).sort((a, b) => b[0] - a[0]).slice(0, 30).map((x) => x.join('  ')); window.__big = [];
    const fmt = (t) => Object.entries(t).map(([k, v]) => [k, v.calls, Math.round(v.ktri)]).sort((a, b) => b[2] - a[2]).slice(0, 28).map((x) => `${String(x[2]).padStart(5)}k tri ${String(x[1]).padStart(4)} calls  ${x[0]}`);
    const sum = (t) => Object.values(t).reduce((a, v) => [a[0] + v.calls, a[1] + v.ktri], [0, 0]).map(Math.round);
    // shadow casters by group
    const sc = {}; g.scene.traverse((o) => { if (o.isMesh && o.castShadow) { const k = label(o).slice(0, 40); sc[k] = (sc[k] || 0) + 1; } });
    // textures by GPU source (three shares one GPU texture per Source): who uses them and how big
    const src = new Map();
    g.scene.traverse((o) => { if (!o.material) return; for (const m of (Array.isArray(o.material) ? o.material : [o.material])) for (const k in m) { const t = m[k]; if (!t?.isTexture) continue; const s = t.source; let e = src.get(s); if (!e) { const im = s.data; const w = im?.width || im?.image?.width || (Array.isArray(im) ? im[0]?.width || im[0]?.image?.width : 0) || 0, h = im?.height || im?.image?.height || (Array.isArray(im) ? im[0]?.height || im[0]?.image?.height : 0) || 0; e = { w, h, cube: t.isCubeTexture || Array.isArray(im), type: t.type, users: new Set(), slots: new Set(), texObjs: new Set(), name: t.name || (im?.src || '').split('/').pop() }; src.set(s, e); } e.users.add(label(o).split('/')[0].slice(0, 22)); e.slots.add(k); e.texObjs.add(t); } });
    const texRows = [...src.values()].map((e) => { const b = e.w * e.h * (e.type === 1016 || e.type === 1015 ? 8 : 4) * (e.cube ? 6 : 1) * 1.33; return { mb: b / 1048576, d: `${e.w}x${e.h} ${[...e.slots].join(',')} texObjs=${e.texObjs.size} users=${[...e.users].slice(0, 4).join(',')}${e.users.size > 4 ? '+' + (e.users.size - 4) : ''} ${e.name || ''}` }; }).sort((a, b) => b.mb - a.mb);
    const totalTexMB = texRows.reduce((a, b) => a + b.mb, 0);
    // by user: texture MB
    const byUser = {}; for (const e of src.values()) { const b = e.w * e.h * 4 * (e.cube ? 6 : 1) * 1.33 / 1048576; for (const u of e.users) byUser[u.split(':').slice(0, 2).join(':')] = (byUser[u.split(':').slice(0, 2).join(':')] || 0) + b / e.users.size; }
    // geometry memory by user
    const gm = {}; const seenG = new Set(); g.scene.traverse((o) => { if (!o.geometry || seenG.has(o.geometry)) return; seenG.add(o.geometry); let b = 0; for (const k in o.geometry.attributes) b += o.geometry.attributes[k].array.byteLength; if (o.geometry.index) b += o.geometry.index.array.byteLength; const k = label(o).split('/')[0].slice(0, 24); gm[k] = (gm[k] || 0) + b / 1048576; });
    // matrixAutoUpdate objects by top group
    const au = {}; let auN = 0; g.scene.traverse((o) => { if (o.matrixAutoUpdate) { auN++; const k = label(o).split('/')[0].slice(0, 24); au[k] = (au[k] || 0) + 1; } });
    const lights = []; g.scene.traverse((o) => { if (o.isLight && (o.intensity > 0 || o.castShadow)) lights.push(o.type + (o.castShadow ? ' shadow' + o.shadow.mapSize.x : '')); });
    const wg = g.world.group, wl = [];
    wg.traverse((o) => { if (!o.isMesh || !o.geometry?.attributes?.position) return; const geo = o.geometry; const n = (geo.index ? geo.index.count : geo.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); if (n < 8000) return; geo.computeBoundingBox(); const b = geo.boundingBox, c = b.getCenter(new THREE.Vector3()), sz = b.getSize(new THREE.Vector3()); const path = []; for (let q = o; q && q !== g.scene; q = q.parent) path.push(q.parent ? q.parent.children.indexOf(q) : ''); const m = Array.isArray(o.material) ? o.material[0] : o.material;
      wl.push([Math.round(n / 1000), path.reverse().join('/'), o.visible && (o.parent?.visible ?? true) ? 'vis' : 'hid', 'c=' + [c.x, c.y, c.z].map(Math.round).join(','), 'size=' + [sz.x, sz.y, sz.z].map(Math.round).join('x'), 'col=' + (m.color?.getHexString?.() || ''), Object.keys(geo.attributes).join('+'), o.castShadow ? 'S' : '', o.name || '', m.name || '', o.frustumCulled ? '' : 'NOCULL']); });
    wl.sort((a, b) => b[0] - a[0]);
    const camp = g.camera.position;
    return { gl: window.__gl, glFrameMs: +window.__glFrameMs.toFixed(1), world: wl.slice(0, 40).map((x) => x.join(' ')), cam: [camp.x, camp.y, camp.z].map(Math.round), big, mainTotal: sum(tally.main), shadowTotal: sum(tally.shadow), main: fmt(tally.main), shadow: fmt(tally.shadow), shadowCasters: Object.entries(sc).sort((a, b) => b[1] - a[1]).slice(0, 15),
      texMB: Math.round(totalTexMB), texSources: src.size, tex: texRows.slice(0, 30).map((x) => x.mb.toFixed(1).padStart(6) + 'MB ' + x.d), texByUser: Object.entries(byUser).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => k + ' ' + v.toFixed(0) + 'MB'),
      geoMB: Object.entries(gm).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => k + ' ' + v.toFixed(1) + 'MB'), autoUpdate: auN, autoUpdateBy: Object.entries(au).sort((a, b) => b[1] - a[1]).slice(0, 15), lights, programs: R.info.programs.length };
  });
  console.log('MAIN pass: calls, ktri', r.mainTotal); r.main.forEach((l) => console.log('  ' + l));
  console.log('GL calls in one frame (name, count, ms) - frame', r.glFrameMs, 'ms'); r.gl.forEach((l) => console.log('  ' + l.join('  ')));
  console.log('CAM', r.cam, 'WORLD meshes >=8k tri:'); r.world.forEach((l) => console.log('  ' + l));
  console.log('BIGGEST main draws (ktri, path, material)'); r.big.forEach((l) => console.log('  ' + l));
  console.log('SHADOW pass: calls, ktri', r.shadowTotal); r.shadow.forEach((l) => console.log('  ' + l));
  console.log('SHADOW CASTERS by group', JSON.stringify(r.shadowCasters));
  console.log('TEXTURES (unique GPU sources)', r.texSources, 'total est MB', r.texMB); r.tex.forEach((l) => console.log('  ' + l));
  console.log('TEX MB by user', JSON.stringify(r.texByUser));
  console.log('GEOMETRY MB by user', JSON.stringify(r.geoMB));
  console.log('matrixAutoUpdate objects', r.autoUpdate, JSON.stringify(r.autoUpdateBy));
  console.log('LIGHTS', JSON.stringify(r.lights), 'programs', r.programs);
} finally { await browser.close(); server.close(); }
