// Scene graph census: objects per top-level group, and how long one scene.updateMatrixWorld takes.
// Usage: node tools/scene-stats.mjs <outDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4328);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4328/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play');
  await new Promise((r) => setTimeout(r, 3000));
  const r = await page.evaluate(() => {
    const g = window.__game, out = [];
    const vset = new Set(g.traffic.vehicles.map((v) => v.group)), pset = new Set(g.peds.map((p) => p.human.group));
    const cat = {};
    for (const top of g.scene.children) {
      let n = 0, auto = 0; top.traverse((o) => { n++; if (o.matrixAutoUpdate) auto++; });
      const k = vset.has(top) ? 'vehicle' : pset.has(top) ? 'ped' : (top.name || top.type);
      cat[k] = cat[k] || { groups: 0, objects: 0, auto: 0 }; cat[k].groups++; cat[k].objects += n; cat[k].auto += auto;
    }
    const t = performance.now(); for (let i = 0; i < 20; i++) g.scene.updateMatrixWorld(true); const umw = (performance.now() - t) / 20;
    let total = 0; g.scene.traverse(() => total++);
    // name the unnamed big groups by a child hint
    const big = g.scene.children.map((top) => { let n = 0; top.traverse(() => n++); return [n, top.name || top.type, top.children.slice(0, 4).map((c) => c.name || c.type).join(',')]; }).sort((a, b) => b[0] - a[0]).slice(0, 15);
    // materials shared by meshes that need different shader programs (three.js re-checks / switches every draw)
    const sig = new Map();
    g.scene.traverse((o) => {
      if (!o.isMesh && !o.isSprite && !o.isPoints) return;
      const ga = o.geometry?.attributes || {};
      const k = [o.isInstancedMesh ? 'inst' : '', o.isSkinnedMesh ? 'skin' : '', ga.color ? 'col' + ga.color.itemSize : '', ga.uv ? 'uv' : '', ga.uv1 ? 'uv1' : '', ga.tangent ? 'tan' : '', ga.normal ? 'n' : '', o.receiveShadow ? 'rs' : '', o.geometry?.morphAttributes?.position ? 'morph' : '', o.isInstancedMesh && o.instanceColor ? 'icol' : ''].filter(Boolean).join('.');
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) { if (!m) continue; let e = sig.get(m); if (!e) sig.set(m, e = { name: m.name || m.type, sigs: new Map() }); e.sigs.set(k, (e.sigs.get(k) || 0) + 1); }
    });
    const mixed = [...sig.values()].filter((e) => e.sigs.size > 1).map((e) => e.name + ' -> ' + [...e.sigs.entries()].map(([k, n]) => k + ' x' + n).join(' | '));
    const per = g.traffic.vehicles.slice(0, 6).map((v) => { const c = {}; v.group.traverse((o) => { const k = o.type + (o.userData.lod ? '(lod)' : '') + (o.parent && o.parent.userData.lod ? '(inLod)' : ''); c[k] = (c[k] || 0) + 1; }); return v.model + ' ' + JSON.stringify(c); });
    return { per, total, umwMs: +umw.toFixed(2), materials: sig.size, mixedCount: mixed.length, mixed: mixed.slice(0, 40) };
  });
  console.log(JSON.stringify(r, null, 1));
} finally { await browser.close(); server.close(); }
