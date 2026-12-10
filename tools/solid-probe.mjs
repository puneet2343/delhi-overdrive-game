// Parliament solidity: drives a car at each estate building from 24 sides (100 km/h) and reports any getting >3 m in.
// Usage: node tools/solid-probe.mjs <outDir>
// Close-up look at drivers: a delivery scooter rider, a police car driver, a cop on foot. Hidden Chrome, real GPU.
// Usage: node tools/look-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'lookshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4342);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4342/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await sleep(3000);
  const r = await page.evaluate(() => {
    const g = window.__game, W = g.world, E = W.estate;
    cancelAnimationFrame(g.raf); g.raf = 0;
    const pip = (x, z, pts) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const a = pts[i], b = pts[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
    const out = [];
    const car = g.traffic.vehicles.find((v) => v.type === 'car' && !v.dead) ?? g.traffic.vehicles.find((v) => !v.dead && v.type !== 'heli');
    g.enterVehicle(car); g.doorTimers = [];
    g.police.addStar = () => {}; g.crime = () => {};
    E.outlines.forEach((poly, k) => {
      let cx = 0, cz = 0; for (const p of poly) { cx += p[0]; cz += p[1]; } cx /= poly.length; cz /= poly.length;
      let R = 0; for (const p of poly) R = Math.max(R, Math.hypot(p[0] - cx, p[1] - cz));
      const res = [];
      for (let a = 0; a < 24; a++) {
        const th = (a / 24) * Math.PI * 2;
        car.x = cx + Math.cos(th) * (R + 20); car.z = cz + Math.sin(th) * (R + 20); car.y = 0.08;
        car.h = th + Math.PI; car.vx = Math.cos(car.h) * 28; car.vz = Math.sin(car.h) * 28; car.w = 0; car.speed = 28; car.hp = car.maxHp;
        car.x0 = car.x; car.z0 = car.z; car.flipped = false; car.airborne = false; car.vy = 0;
        let maxDepth = 0, deepest = null;
        g.input.keys.add('w');
        for (let i = 0; i < 300; i++) {
          // keep pointing at the centre (no steering needed: just re-aim the heading each step)
          g.step(1 / 60);
          if (car.wrecked || car.dead) break;
          if (pip(car.x, car.z, poly)) {
            // depth = distance to the outline edge
            let bd = Infinity; for (let j = 0; j < poly.length; j++) { const A = poly[j], B = poly[(j + 1) % poly.length]; const ex = B[0] - A[0], ez = B[1] - A[1], L2 = ex * ex + ez * ez || 1; const t = Math.max(0, Math.min(1, ((car.x - A[0]) * ex + (car.z - A[1]) * ez) / L2)); bd = Math.min(bd, Math.hypot(car.x - A[0] - ex * t, car.z - A[1] - ez * t)); }
            if (bd > maxDepth) { maxDepth = bd; deepest = [Math.round(car.x), Math.round(car.z)]; }
          }
        }
        g.input.keys.delete('w');
        res.push({ a, depth: +maxDepth.toFixed(1), at: deepest });
      }
      out.push({ k, deep: res.filter((q) => q.depth > 3).map((q) => q.a + ':' + q.depth + '@' + q.at) });
    });
    return out;
  });
  for (const o of r) console.log(JSON.stringify(o));
} finally { await browser.close(); server.close(); }
