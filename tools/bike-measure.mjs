// Measure the motorbike model in the game's frame: handlebar grips, foot pegs, seat and pillion heights (for rider IK).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const outDir = process.argv[2] || 'out';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4361);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:4361/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await new Promise((r) => setTimeout(r, 3000));
  const r = await page.evaluate(() => {
    const { Vehicle } = window.__dbg; const v = new Vehicle('bike');
    v.group.position.set(0, 0, 0); v.group.rotation.set(0, 0, 0); v.group.updateMatrixWorld(true);
    const P = []; const inv = v.group.matrixWorld.clone().invert(); const p = new v.group.position.constructor();
    v.group.traverse((o) => { if (!o.isMesh || o.userData.wheel || !o.visible) return; let w = o; while (w && w !== v.group) { if (w.userData.wheel) return; w = w.parent; }
      const pos = o.geometry.attributes.position; for (let i = 0; i < pos.count; i += 1) { p.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(inv); P.push([p.x, p.y, p.z]); } });
    const sel = (f) => P.filter(f);
    const best = (a, k, s) => a.reduce((m, q) => (s * q[k] > s * m[k] ? q : m), a[0]);
    const r3 = (q) => q && q.map((x) => +x.toFixed(3));
    const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
    const out = { box: [Math.min(...xs), Math.max(...xs), Math.max(...ys)].map((x) => +x.toFixed(2)), seat: v.seatSpot ? v.seatSpot() : null };
    for (const [y0, y1] of [[0.8, 0.95], [0.95, 1.05], [1.05, 1.15]]) {
      const a = sel((q) => q[0] > 0.1 && q[1] > y0 && q[1] < y1);
      out['gripR' + y0] = r3(a.length && best(a, 2, 1)); out['gripL' + y0] = r3(a.length && best(a, 2, -1));
    }
    for (const [y0, y1] of [[0.2, 0.3], [0.3, 0.4]]) {
      const a = sel((q) => q[1] > y0 && q[1] < y1 && q[0] > -0.4 && q[0] < 0.25);
      out['pegR' + y0] = r3(a.length && best(a, 2, 1)); out['pegL' + y0] = r3(a.length && best(a, 2, -1));
    }
    for (const x0 of [-0.8, -0.6, -0.4, -0.2, 0, 0.2]) { const a = sel((q) => Math.abs(q[2]) < 0.08 && q[0] > x0 && q[0] < x0 + 0.2); out['top' + x0] = a.length ? +Math.max(...a.map((q) => q[1])).toFixed(3) : null; }
    return out;
  });
  console.log(JSON.stringify(r, null, 1));
} finally { await browser.close(); server.close(); }
