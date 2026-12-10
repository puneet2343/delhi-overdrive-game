// Weapon pictures for the weapon wheel / HUD: each gun model rendered side-on (as held, barrel right) on black and
// on white, alpha worked out from the difference -> transparent PNGs in public/assets/icons/<id>.png
//   node tools/gun-icons.mjs [outDir=out]   (then python tools/gun-icons-alpha.py)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out'] = process.argv.slice(2);
const tmp = path.resolve('data/icon_raw'); fs.mkdirSync(tmp, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4351);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 800 });
  await page.goto('http://localhost:4351/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  const shots = await page.evaluate(() => {
    const g = window.__game, T = window.__THREE, r = g.renderer;
    const W = 512, H = 256, out = {};
    r.setPixelRatio(1); r.setSize(W, H, false);
    const sc = new T.Scene(); sc.environment = g.scene.environment;
    const key = new T.DirectionalLight(0xffffff, 2.6); key.position.set(2, 4, 5); sc.add(key);
    const rim = new T.DirectionalLight(0xffffff, 1.6); rim.position.set(-3, 2, -4); sc.add(rim);
    sc.add(new T.HemisphereLight(0xffffff, 0x445566, 1.1));
    const cam = new T.PerspectiveCamera(14, W / H, 0.05, 100);
    for (const [id, src] of g.arsenal.gunModels) {
      const m = src.clone(true); m.visible = true; m.position.set(0, 0, 0);
      // a slight turn towards the viewer so it reads as 3D, not a flat cut-out
      const holder = new T.Group(); holder.add(m); holder.rotation.y = -0.18; holder.rotation.x = 0.08;
      sc.add(holder); holder.updateMatrixWorld(true);
      const box = new T.Box3().setFromObject(holder), size = box.getSize(new T.Vector3()), c = box.getCenter(new T.Vector3());
      holder.position.sub(c);
      const fit = Math.max(size.x / (W / H), size.y) * 1.12;   // a little margin
      const d = fit / 2 / Math.tan((cam.fov * Math.PI) / 360) + size.z / 2;
      cam.position.set(0, 0, d); cam.lookAt(0, 0, 0); cam.updateProjectionMatrix();
      out[id] = {};
      for (const bg of ['black', 'white']) {
        sc.background = new T.Color(bg === 'black' ? 0x000000 : 0xffffff);
        r.setRenderTarget(null); r.render(sc, cam);
        out[id][bg] = r.domElement.toDataURL('image/png');
      }
      sc.remove(holder);
    }
    return out;
  });
  for (const [id, o] of Object.entries(shots)) for (const [bg, url] of Object.entries(o)) fs.writeFileSync(path.join(tmp, `${id}_${bg}.png`), Buffer.from(url.split(',')[1], 'base64'));
  console.log('rendered', Object.keys(shots).join(','));
} finally { await browser.close(); server.close(); }
