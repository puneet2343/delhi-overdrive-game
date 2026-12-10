// Headless audit: places on drivable roads where a solid (fence, pier, wall, tree, building) sits inside the road.
// Usage: node tools/road-audit.mjs <outDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.hdr': 'application/octet-stream', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; fs.readFile(path.resolve(outDir, '.' + p), (e, d) => { if (e) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' }).end(d); }); }).listen(4322);
const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4322/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  const r = await page.evaluate(() => {
    const g = window.__game, w = g.world, out = [];
    for (const rd of w.map.roads) {
      if (!rd.d || rd.b) continue;   // drivable, not bridges
      for (let i = 0; i + 1 < rd.p.length; i++) {
        const [ax, az] = rd.p[i], [bx, bz] = rd.p[i + 1], L = Math.hypot(bx - ax, bz - az);
        for (let t = 0; t <= L; t += 3) {
          const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L;
          const nx = -(bz - az) / L, nz = (bx - ax) / L;
          for (const side of [-1, 1]) {
            // a point 1 m inside the road edge
            const o = (rd.w / 2 - 1.0) * side, px = x + nx * o, pz = z + nz * o;
            if (w.solidAt(px, pz, 0.2)) { const q = w.solids.query(px, pz, 2, []); const k = q.map((s) => s.kind === 'circle' ? 'c' + s.r.toFixed(1) : 'p' + (s.top ?? '-') + ':' + Math.round(s.maxx - s.minx) + 'x' + Math.round(s.maxz - s.minz)).join(','); out.push([Math.round(px), Math.round(pz), rd.n || rd.k, rd.w, k]); }
          }
        }
      }
    }
    // group nearby hits
    const groups = [];
    for (const h of out) { const gr = groups.find((q) => Math.hypot(q.x - h[0], q.z - h[1]) < 25 && q.n === h[2]); if (gr) gr.k++; else groups.push({ x: h[0], z: h[1], n: h[2], w: h[3], k: 1, what: h[4] }); }
    const st = g.start0;
    groups.forEach((q) => (q.dStart = Math.round(Math.hypot(q.x - st.x, q.z - st.z))));
    groups.sort((a, b) => a.dStart - b.dStart);
    // parked cars at start: overlap with solids?
    const parked = g.traffic.vehicles.filter((v) => Math.hypot(v.x - st.x, v.z - st.z) < 40).map((v) => {
      const cx = Math.cos(v.h), cz = Math.sin(v.h);
      const hit = [-2.4, 0, 2.4].some((t) => w.solidAt(v.x + cx * t, v.z + cz * t, 1.0));
      return v.model + (hit ? ' IN-WALL' : ' ok');
    });
    return { hits: out.length, groups: groups.slice(0, 30), parked };
  });
  console.log(JSON.stringify(r, null, 0));
} finally { await browser.close(); server.close(); }
