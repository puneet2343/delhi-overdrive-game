// Why is traffic standing still? For each stopped AI car: what is ahead of it. Usage: node tools/jam-probe.mjs <outDir> [secs]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', secs = '30'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4333);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4333/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.$eval('#play', (b) => b.click()); await sleep(3500);
  await page.evaluate(() => { const g = window.__game; g.introT = -1; g.police.addStar = () => {}; g.crime = () => {}; });
  await sleep(+secs * 1000);
  const r = await page.evaluate(() => {
    const g = window.__game, out = [];
    for (const v of g.traffic.vehicles) {
      if (v.dead || !v.ai || v.driver !== 'ai' || Math.hypot(v.vx, v.vz) > 0.3) continue;
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      let best = null;
      const look = (o, kind) => { const dx = o.x - v.x, dz = o.z - v.z, a = dx * fx + dz * fz, s = Math.abs(-dx * fz + dz * fx); if (a > 0 && a < 40 && s < 2.2 && (!best || a < best.a)) best = { a: +a.toFixed(1), s: +s.toFixed(1), kind }; };
      for (const o of g.traffic.vehicles) if (o !== v && !o.dead) look(o, `veh ${o.type} drv=${o.driver} ai=${!!o.ai} spd=${Math.hypot(o.vx, o.vz).toFixed(1)} hold=${!!o.ai?.hold} keep=${o.keep}`);
      for (const p of g.peds) if (p.down === 0) look(p, `ped cop=${p.cop} task=${p.task?.kind}`);
      out.push({ d: Math.round(Math.hypot(v.x - g.player.x, v.z - g.player.z)), type: v.type, target: +v.ai.target?.toFixed?.(1), wait: +(v.ai.wait ?? 0).toFixed(1), edge: v.ai.ref.edge.name, s: Math.round(v.ai.s), len: Math.round(v.ai.ref.edge.len), ahead: best });
    }
    return out;
  });
  for (const x of r) console.log(JSON.stringify(x));
} finally { await browser.close(); server.close(); }
