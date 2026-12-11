// Instrument cluster close-ups: the dial needles at 0 / 60 / 140 km/h (rpm to match).
// Usage: node tools/cluster-shot.mjs <outDir> <shotDir> [models=sclass,polo]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'steershots', list = 'sclass,polo'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4398);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.setViewport({ width: 900, height: 560 });
  await page.evaluateOnNewDocument(() => { localStorage.setItem('do_hud_off', '1'); });
  await page.goto('http://localhost:4398/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 }); await page.$eval('#play', (b) => b.click());
  await new Promise((r) => setTimeout(r, 3000));
  for (const model of list.split(',')) {
    const info = await page.evaluate((model) => {
      const g = window.__game, { Vehicle, forceModel } = window.__dbg;
      cancelAnimationFrame(g.raf); g.raf = 0;
      const type = ['lambo', 'bmw', 'merc', 'urus'].includes(model) ? 'sport' : model === 'truck' ? 'truck' : 'car';
      forceModel(model); const v = new Vehicle(type);
      if (!v.needles.length) return { model, err: 'no needles', got: v.model };
      v.x = g.player.x + 30; v.z = g.player.z; v.h = 0; v.y = 0.08; g.scene.add(v.group);
      window.__sv = v;
      v.group.position.set(v.x, v.y, v.z); v.group.rotation.y = -v.h; v.group.updateMatrixWorld(true); const sw = v.needles[0].o;
      const p = sw.getWorldPosition(new (sw.position.constructor)());
      return { model, got: v.model, swPos: [p.x - v.x, p.y - v.y, p.z - v.z].map((x) => +x.toFixed(2)), needles: v.needles.map((n) => n.key + ' axis ' + n.axis.toArray().map((x) => x.toFixed(2)).join(',')) };
    }, model);
    console.log(JSON.stringify(info));
    if (info.err) continue;
    for (const which of [0, 1]) for (const deg of (process.env.DEGS ?? '0,40,80,120').split(',').map(Number)) {
      const ok = await page.evaluate((which, deg) => {
        const g = window.__game, v = window.__sv, { Vehicle } = window.__dbg;
        const nd = v.needles[which]; if (!nd) return false;
        const p0 = nd.o.getWorldPosition(nd.o.position.clone());
        Vehicle.cam.x = p0.x - 0.6; Vehicle.cam.z = p0.z; v.driver = null; v.vx = 0;
        for (let i = 0; i < 30; i++) { v.lastSync = i === 0 ? -1 : v.lastSync; v.sync(performance.now() / 1000 + i * 0.05); }
        nd.o.quaternion.copy(nd.q0).multiply(new nd.q0.constructor().setFromAxisAngle(nd.axis, -deg * Math.PI / 180)); nd.o.updateMatrix();
        v.group.updateMatrixWorld(true);
        if (v.steerWheel) v.steerWheel.o.visible = false;
        const c = nd.o.getWorldPosition(nd.o.position.clone()), ax = nd.axis.clone().applyQuaternion(v.group.quaternion);
        g.camera.position.copy(c).addScaledVector(ax, 0.42); g.camera.lookAt(c);
        g.camera.near = 0.02; g.camera.fov = 30; g.camera.updateProjectionMatrix(); g.camera.updateMatrixWorld(true);
        g.renderFrame(0); return true;
      }, which, deg);
      if (ok) await page.screenshot({ path: path.join(shotDir, `${model}_n${which}_cw${deg}.png`) });
    }
    await page.evaluate(() => { const g = window.__game; g.scene.remove(window.__sv.group); });
  }
  console.log('errors', errs.length ? errs.slice(0, 4) : 'none');
} finally { await browser.close(); server.close(); }
