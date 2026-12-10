// Link preview picture (og:image) from the live start screen: node tools/og-shot.mjs <outDir> <png>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', png = 'app/opengraph-image.png'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4348);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630 });
  await page.goto('http://localhost:4348/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await new Promise((r) => setTimeout(r, 6000));   // the aerial orbit has settled
  // the picture is the city + title: no controls list or button (the OSM credit stays: the picture shows map data)
  await page.addStyleTag({ content: '.controls, #play { display: none !important; } .hero { margin-top: 140px; }' });
  await new Promise((r) => setTimeout(r, 300));
  await page.screenshot({ path: png });
  console.log('saved', png);
} finally { await browser.close(); server.close(); }
