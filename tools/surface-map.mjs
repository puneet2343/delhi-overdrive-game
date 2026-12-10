// Top view around a point with dots showing what the physics thinks the ground is (red road, yellow path, green grass).
// Usage: node tools/surface-map.mjs <outDir> <png> [x z halfSize]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', png = 'surface.png', X, Z, HS = '120'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4325);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage(); await page.setViewport({ width: 1000, height: 1000 });
  await page.goto('http://localhost:4325/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play');
  await new Promise((r) => setTimeout(r, 3000));
  await page.evaluate((X, Z, HS) => {
    const g = window.__game, T = window.__THREE; cancelAnimationFrame(g.raf); g.raf = 0;
    for (const el of document.querySelectorAll('body *')) if (el.tagName !== 'CANVAS' && !el.querySelector('canvas')) el.style.visibility = 'hidden';
    const cx = X === undefined ? g.player.x : +X, cz = Z === undefined ? g.player.z : +Z, hs = +HS;
    const cam = new T.OrthographicCamera(-hs, hs, hs, -hs, 1, 2000);
    cam.position.set(cx, 600, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz);
    g.world.update(cx, cz);
    g.renderer.setPixelRatio(1); g.renderer.setSize(1000, 1000, false);
    g.renderer.render(g.scene, cam);
    const src = g.renderer.domElement;
    const c = document.createElement('canvas'); c.width = 1000; c.height = 1000;
    const x2 = c.getContext('2d'); x2.drawImage(src, 0, 0, 1000, 1000);
    const step = hs / 30;
    for (let x = cx - hs; x <= cx + hs; x += step) for (let z = cz - hs; z <= cz + hs; z += step) {
      const s = g.world.surfaceAt(x, z, 0.08);
      x2.fillStyle = s === 'road' ? '#ff2020' : s === 'path' ? '#ffd800' : '#00c040';
      const px = ((x - cx) / hs * 0.5 + 0.5) * 1000, pz = ((z - cz) / hs * 0.5 + 0.5) * 1000;
      x2.fillRect(px - 3, pz - 3, 6, 6);
    }
    x2.fillStyle = '#000'; x2.font = '20px sans-serif'; x2.fillText(`centre ${cx.toFixed(0)}, ${cz.toFixed(0)}  half ${hs} m  red=road yellow=path green=grass`, 10, 990);
    c.style.cssText = 'position:fixed;left:0;top:0;z-index:99;visibility:visible'; c.id = 'sm'; document.body.appendChild(c);
  }, X, Z, HS);
  const el = await page.$('#sm'); await el.screenshot({ path: png });
} finally { await browser.close(); server.close(); }
