// How long each loading step takes (the text under the loading bar), plus a CPU profile of the whole load.
// Usage: node tools/load-prof.mjs <outDir> [port=4378]   (build with NOMIN=1 for readable function names)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', port = '4378'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; } fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(+port);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  await page.evaluateOnNewDocument(() => { window.__steps = []; const t0 = performance.now(); let last = ''; const poll = () => { const el = document.getElementById('loading'); const s = el ? el.textContent.trim() : (document.getElementById('play') ? 'READY' : ''); if (s !== last) { window.__steps.push([Math.round(performance.now() - t0), s]); last = s; } if (s !== 'READY') setTimeout(poll, 20); }; poll(); });
  const cdp = await page.target().createCDPSession();
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 }); await cdp.send('Profiler.start');
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  const { profile } = await cdp.send('Profiler.stop');
  const steps = await page.evaluate(() => window.__steps);
  for (let i = 0; i < steps.length; i++) console.log(String(steps[i][0]).padStart(6) + ' ms  +' + String((steps[i + 1]?.[0] ?? steps[i][0]) - steps[i][0]).padStart(6) + '  ' + steps[i][1]);
  const byId = new Map(profile.nodes.map((n) => [n.id, n])), total = new Map(), parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const nm = (n) => (n.callFrame.functionName || '(anon)') + ' ' + n.callFrame.url.split('/').pop() + ':' + n.callFrame.lineNumber;
  profile.samples.forEach((id, i) => { const dt = profile.timeDeltas[i] || 0; const seen = new Set(); for (let q = id; q; q = parent.get(q)) { const k = nm(byId.get(q)); if (seen.has(k)) continue; seen.add(k); total.set(k, (total.get(k) || 0) + dt); } });
  console.log('INCLUSIVE CPU during load (ms):');
  console.log([...total.entries()].filter(([k]) => !/^\((idle|program|root)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 45).map(([k, v]) => String(Math.round(v / 1000)).padStart(7) + '  ' + k).join('\n'));
} finally { await browser.close(); server.close(); }
