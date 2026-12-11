// GPU time per frame (EXT_disjoint_timer_query) with parts of the scene switched off, game loop stopped.
// Tells what the graphics chip actually spends its time on. Usage: node tools/gpu-ab.mjs <outDir> [mode=start|drive] [w h] [port]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', mode = 'start', vw = '1280', vh = '720', port = '4373'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; } fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(+port);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); await page.setViewport({ width: +vw, height: +vh });
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play');
  await sleep(4000);
  if (mode === 'drive') {
    await page.evaluate(() => { const g = window.__game, pl = g.player; const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead && !v.keep); cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z)); g.enterVehicle(cars[0]); });
    await page.keyboard.down('KeyW'); await sleep(8000); await page.keyboard.up('KeyW');
  }
  const out = await page.evaluate(async () => {
    const g = window.__game, R = g.renderer, gl = R.getContext(), THREE = window.__THREE;
    cancelAnimationFrame(g.raf); g.raf = 0;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const gpu = async (n = 30) => {
      const res = [];
      for (let i = 0; i < n; i++) {
        const q = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        R.render(g.scene, g.camera); gl.endQuery(ext.TIME_ELAPSED_EXT);
        await new Promise((r) => setTimeout(r, 0));
        for (let k = 0; k < 50 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); k++) await new Promise((r) => setTimeout(r, 2));
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) res.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
        gl.deleteQuery(q);
      }
      res.sort((a, b) => a - b); return +res[Math.floor(res.length / 2)].toFixed(2);
    };
    const vset = new Set(g.traffic.vehicles.map((v) => v.group));
    const pset = new Set(g.peds.map((p) => p.human.group)); pset.add(g.player.human.group);
    const under = (o, set) => { for (let q = o; q; q = q.parent) if (set.has(q)) return true; return false; };
    const hide = (pred) => { const h = []; g.scene.traverse((o) => { if ((o.isMesh || o.isPoints || o.isSprite || o.isLine) && o.visible && pred(o)) { o.visible = false; h.push(o); } }); return () => h.forEach((o) => (o.visible = true)); };
    const W = g.world.group, est = g.world.estate;
    const r = {};
    await gpu(10); r.base = await gpu();
    // draw order: opaque front-to-back by distance first (fewer hidden pixels shaded) vs three's default (material first)
    R.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id);
    await gpu(5); r.sortNearFirst = await gpu();
    R.setOpaqueSort(null);
    // overdraw: how many fragments per pixel pass the depth test with the default order (count with additive blend)
    {
      const ov = new THREE.MeshBasicMaterial({ color: 0x010101, blending: THREE.AdditiveBlending, depthWrite: true, depthTest: true });
      const prevOv = g.scene.overrideMaterial, prevBg = g.scene.background, prevTone = R.toneMapping; g.scene.overrideMaterial = ov; g.scene.background = new THREE.Color(0); R.toneMapping = THREE.NoToneMapping;
      const sm = R.shadowMap.autoUpdate; R.shadowMap.autoUpdate = false;
      const cnt = async (sorter) => { R.setOpaqueSort(sorter); R.render(g.scene, g.camera); const w = R.domElement.width, h = R.domElement.height, px = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i]; return +(s / (w * h)).toFixed(2); };
      r.fragsPerPixel_default = await cnt(null);
      r.fragsPerPixel_nearFirst = await cnt((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id);
      R.setOpaqueSort(null); g.scene.overrideMaterial = prevOv; g.scene.background = prevBg; R.toneMapping = prevTone; R.shadowMap.autoUpdate = sm;
    }
    // shadow pass alone: keep the map, skip redrawing it
    R.shadowMap.autoUpdate = false; R.shadowMap.needsUpdate = false; r.noShadowPass = await gpu(); R.shadowMap.autoUpdate = true;
    const pr = R.getPixelRatio();
    R.setPixelRatio(0.5); r.pr05 = await gpu(); R.setPixelRatio(1); r.pr10 = await gpu(); R.setPixelRatio(pr);
    const tests = {
      vehicles: (o) => under(o, vset), people: (o) => o.isSkinnedMesh || under(o, pset),
      estate: (o) => est && (under(o, new Set([est.group])) ), estateInterior: (o) => est && under(o, new Set([est.interior])),
      transparent: (o) => (Array.isArray(o.material) ? o.material : [o.material]).some((m) => m?.transparent),
      instanced: (o) => o.isInstancedMesh, trees: (o) => /bark|leaf|acacia|crown|trunk/i.test((Array.isArray(o.material) ? o.material[0] : o.material)?.name || '') || under(o, new Set([g.nearTrees?.group].filter(Boolean))),
      worldMeshes: (o) => o.parent === W && !o.isInstancedMesh, props: (o) => g.props && under(o, new Set([g.props.group])),
    };
    for (const [k, pred] of Object.entries(tests)) { const un = hide(pred); r['no_' + k] = await gpu(); un(); }
    // shader cost: every standard / physical material as plain Lambert-free "basic" (no lighting) -> how much is lighting
    const swaps = []; g.scene.traverse((o) => { if (!o.isMesh || o.isSkinnedMesh) return; const m = o.material; if (Array.isArray(m)) return; if (m.isMeshPhysicalMaterial || m.isMeshStandardMaterial) { swaps.push([o, m]); } });
    const basic = new Map(); for (const [o, m] of swaps) { let b = basic.get(m); if (!b) { b = new THREE.MeshBasicMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors, transparent: m.transparent, opacity: m.opacity, side: m.side }); basic.set(m, b); } o.material = b; }
    await gpu(5); r.unlit = await gpu(); for (const [o, m] of swaps) o.material = m;
    // physical (clearcoat etc.) -> standard
    const ph = []; g.scene.traverse((o) => { if (o.isMesh && !Array.isArray(o.material) && o.material.isMeshPhysicalMaterial) ph.push([o, o.material]); });
    const st = new Map(); for (const [o, m] of ph) { let s = st.get(m); if (!s) { s = new THREE.MeshStandardMaterial(); THREE.MeshStandardMaterial.prototype.copy.call(s, m); st.set(m, s); } o.material = s; }
    await gpu(5); r.physicalAsStandard = await gpu(); for (const [o, m] of ph) o.material = m; r.physicalCount = ph.length;
    // fog off
    const fog = g.scene.fog; g.scene.fog = null; g.scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => (m.needsUpdate = true)); }); await gpu(5); r.noFog = await gpu(); g.scene.fog = fog; g.scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => (m.needsUpdate = true)); }); await gpu(5);
    // world group children one by one (biggest GPU effect)
    const kids = [];
    for (let i = 0; i < W.children.length; i++) { const c = W.children[i]; if (!c.visible) continue; c.visible = false; const t = await gpu(12); c.visible = true; const m = c.isMesh ? (Array.isArray(c.material) ? c.material[0] : c.material) : null; kids.push([+(r.base - t).toFixed(2), i, c.type, c.name || '', m ? (m.type + ' ' + (m.name || '') + ' #' + (m.color?.getHexString?.() || '')) : c.children.length + ' kids']); }
    kids.sort((a, b) => b[0] - a[0]);
    r.worldKids = kids.slice(0, 14).map((k) => k.join(' '));
    r.size = [R.domElement.width, R.domElement.height];
    return r;
  });
  console.log(JSON.stringify({ ...out, worldKids: undefined }, null, 0));
  console.log('world group children (GPU ms saved when hidden, index, type, material):'); out.worldKids.forEach((l) => console.log('  ' + l));
} finally { await browser.close(); server.close(); }
