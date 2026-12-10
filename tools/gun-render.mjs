// Each gun model alone, side-on (barrel should point RIGHT, top UP): node tools/gun-render.mjs <outDir> <png>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', png = 'guns.png'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4350);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 800 });
  await page.goto('http://localhost:4350/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  const url = await page.evaluate(() => {
    const g = window.__game, a = g.arsenal;
    const Scene = g.scene.constructor, sc = new Scene();
    sc.background = g.scene.background; sc.environment = g.scene.environment;
    const cam = g.camera.clone(); cam.fov = 30; cam.aspect = 1.5; cam.updateProjectionMatrix();
    const ids = [...a.gunModels.keys()];
    ids.forEach((id, i) => {
      const m = a.gunModels.get(id).clone(true); m.visible = true;
      m.position.set((i % 4) * 1.6 - 2.4, 1.2 - Math.floor(i / 4) * 1.1, 0);
      sc.add(m);
    });
    cam.position.set(0, 0.1, 8.5); cam.lookAt(0, 0.1, 0);
    g.renderer.setRenderTarget(null);
    g.renderer.render(sc, cam);
    return g.renderer.domElement.toDataURL('image/png');
  });
  fs.writeFileSync(png, Buffer.from(url.split(',')[1], 'base64'));
  console.log('saved', png, 'order:', await page.evaluate(() => [...window.__game.arsenal.gunModels.keys()].join(',')));
} finally { await browser.close(); server.close(); }
