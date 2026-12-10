// Lighting check: four views from the start (towards the sun, away, both sides) + one from the air.
// Usage: node tools/sun-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'sunshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4335);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4335/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play'); await sleep(4000);
  await page.evaluate(() => { const g = window.__game; g.introT = -1; document.getElementById('guide')?.remove(); });
  const sunYaw = await page.evaluate(() => Math.atan2(window.__game.sunOff.z, window.__game.sunOff.x));
  for (const [name, off] of [['toward_sun', 0], ['away', Math.PI], ['side_a', Math.PI / 2], ['side_b', -Math.PI / 2]]) {
    await page.evaluate((y) => { const g = window.__game; g.camYaw = y; g.camPitch = 0.06; g.camIdle = 0; }, sunYaw + off);
    await sleep(900);
    await page.screenshot({ path: `${shotDir}/${name}.png` });
  }
} finally { await browser.close(); server.close(); }
