// CPU profile of the render call alone (game loop stopped): where three.js spends the frame on the CPU.
// Usage: node tools/render-prof.mjs <outDir> [frames=120] [port=4372]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', framesArg = '120', port = '4372'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; } fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(+port);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--disable-gpu-vsync', '--disable-frame-rate-limit'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play');
  await new Promise((r) => setTimeout(r, 5000));
  await page.evaluate(() => { const g = window.__game; cancelAnimationFrame(g.raf); g.raf = 0; for (let i = 0; i < 10; i++) g.renderFrame(0); });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 }); await cdp.send('Profiler.start');
  const ms = await page.evaluate((n) => { const g = window.__game; const R = g.renderer; const t = performance.now(); let um = 0; for (let i = 0; i < n; i++) { const a = performance.now(); g.scene.updateMatrixWorld(); um += performance.now() - a; R.render(g.scene, g.camera); } R.getContext().finish(); return { perFrame: +((performance.now() - t) / n).toFixed(2), updateMatrixWorld: +(um / n).toFixed(2) }; }, +framesArg);
  const { profile } = await cdp.send('Profiler.stop');
  const byId = new Map(profile.nodes.map((n) => [n.id, n])); const self = new Map(); const total = new Map();
  const parent = new Map(); for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const name = (n) => (n.callFrame.functionName || '(anon)') + ':' + n.callFrame.url.split('/').pop() + ':' + n.callFrame.lineNumber + ':' + n.callFrame.columnNumber;
  profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i] || 0; const n = byId.get(id); self.set(name(n), (self.get(name(n)) || 0) + dt); const seen = new Set(); for (let q = id; q; q = parent.get(q)) { const k = name(byId.get(q)); if (seen.has(k)) continue; seen.add(k); total.set(k, (total.get(k) || 0) + dt); } });
  const tot = [...self.values()].reduce((a, b) => a + b, 0);
  console.log('render only:', JSON.stringify(ms), 'profile ms', Math.round(tot / 1000));
  console.log('SELF'); console.log([...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => (v / 1000).toFixed(0).padStart(6) + ' ' + (100 * v / tot).toFixed(1).padStart(5) + '% ' + k).join('\n'));
  console.log('TOTAL (inclusive)'); console.log([...total.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => (v / 1000).toFixed(0).padStart(6) + ' ' + (100 * v / tot).toFixed(1).padStart(5) + '% ' + k).join('\n'));
} finally { await browser.close(); server.close(); }
