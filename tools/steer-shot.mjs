// Driver's-eye pictures of each car with a steering wheel part: wheel turned left / straight / right, to check the
// wheel turns about its own column. Usage: node tools/steer-shot.mjs <outDir> <shotDir> [models=ciaz,wagonr,...]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'steershots', list = 'ciaz,wagonr,polo,endeavour,sclass,lambo'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4396);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: [...(process.env.CPU ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--enable-gpu']), '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 900, height: 560 });
  await page.evaluateOnNewDocument(() => { localStorage.setItem('do_hud_off', '1'); });
  await page.goto('http://localhost:4396/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 }); await page.$eval('#play', (b) => b.click());
  await new Promise((r) => setTimeout(r, 3000));
  for (const model of list.split(',')) {
    const info = await page.evaluate((model) => {
      const g = window.__game, { Vehicle, forceModel } = window.__dbg;
      cancelAnimationFrame(g.raf); g.raf = 0;
      const type = ['lambo', 'bmw', 'merc', 'urus'].includes(model) ? 'sport' : model === 'truck' ? 'truck' : 'car';
      forceModel(model); const v = new Vehicle(type);
      if (!v.steerWheel) return { model, err: 'no steering wheel part', got: v.model };
      v.x = g.player.x + 30; v.z = g.player.z; v.h = 0; v.y = 0.08; g.scene.add(v.group);
      window.__sv = v;
      v.group.position.set(v.x, v.y, v.z); v.group.rotation.y = -v.h; v.group.updateMatrixWorld(true); const sw = v.steerWheel.o;
      const p = sw.getWorldPosition(new (sw.position.constructor)());
      return { model, got: v.model, swPos: [p.x - v.x, p.y - v.y, p.z - v.z].map((x) => +x.toFixed(2)), axis: v.steerWheel.axis.toArray().map((x) => +x.toFixed(2)), hub: sw.userData.hubParts, R: sw.userData.radius };
    }, model);
    console.log(JSON.stringify(info));
    if (info.err) continue;
    for (const [tag, s] of [['C', 0], ['L', -1], ['R', 1], ['H', 0]]) {
      await page.evaluate((s, hide) => {
        const g = window.__game, v = window.__sv;
        const { Vehicle } = window.__dbg;
        v.group.updateMatrixWorld(true);
        const sw = v.steerWheel.o; const p = sw.getWorldPosition(sw.position.clone());
        // the camera first (the car picks its detail level by the distance to it), then draw the car
        Vehicle.cam.x = p.x - Math.cos(v.h) * 0.75; Vehicle.cam.z = p.z - Math.sin(v.h) * 0.75;
        v.steerWheel.o.visible = !hide; v.steerVis = s * v.cfg.lock; v.lastSync = -1; v.sync(performance.now() / 1000); v.group.updateMatrixWorld(true);
        // eye: behind and above the wheel (driver's head), looking at the wheel hub
        const fx = Math.cos(v.h), fz = Math.sin(v.h);
        g.camera.position.set(p.x - fx * 0.75, p.y + 0.28, p.z - fz * 0.75);
        g.camera.lookAt(p.x + fx * 0.2, p.y - 0.02, p.z + fz * 0.2);
        g.camera.near = 0.05; g.camera.fov = 62; g.camera.updateProjectionMatrix();
        g.camera.updateMatrixWorld(true); g.renderFrame(0);
        return { full: !!v.full?.visible, mid: !!v.mid?.visible, detail: v.detail(), turns: v.cfg.turns, lock: v.cfg.lock, q: v.steerWheel.o.quaternion.toArray().map((x) => +x.toFixed(3)), sv: +v.steerVis.toFixed(3) };
      }, s, tag === 'H').then((d) => console.log(tag, JSON.stringify(d)));
      await page.screenshot({ path: path.join(shotDir, `${model}_${tag}.png`) });
    }
    await page.evaluate(() => { const g = window.__game; g.scene.remove(window.__sv.group); });
  }
  console.log('errors', errs.length ? errs.slice(0, 4) : 'none');
} finally { await browser.close(); server.close(); }
