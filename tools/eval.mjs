// Load the game (hidden Chrome, real GPU), press Play, wait, run a JS snippet from a file in the page, print its result.
// The snippet is the body of an async function with `g` = the game and `THREE`. Usage: node tools/eval.mjs <outDir> <snippet.js> [waitMs=5000] [port=4376]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', file, wait = '5000', port = '4376'] = process.argv.slice(2);
const code = fs.readFileSync(file, 'utf8');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; } fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(+port);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`http://localhost:${port}/`, { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.evaluate(() => document.querySelector('#play').click());
  await new Promise((r) => setTimeout(r, +wait));
  // the snippet may be split into parts by lines "//SHOT <file.png>": each part runs, then a picture is saved
  const parts = code.split(/^\/\/SHOT (.+)$/m);
  let r;
  for (let i = 0; i < parts.length; i += 2) {
    r = await page.evaluate(`(async () => { const g = window.__game, THREE = window.__THREE; ${parts[i]} })()`);
    if (r !== undefined) console.log(JSON.stringify(r, null, 1));
    if (parts[i + 1]) { await new Promise((res) => setTimeout(res, 200)); await page.screenshot({ path: parts[i + 1].trim() }); }
  }
  if (errs.length) console.log('ERRORS', errs.slice(0, 5));
} finally { await browser.close(); server.close(); }
