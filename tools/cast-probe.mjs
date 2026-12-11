// The Indian people models in the game: every model of public/assets/models/people/people.json lined up on the
// Parliament lawn, standing (idle) and walking, plus painted looks (MP kurta / Nehru jacket, staff). Hidden Chrome.
// Usage: node tools/cast-probe.mjs <outDir> <shotDir> [gpu]   (gpu = use the real GPU, else swiftshader)
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'castshots', gpu = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4319);
const args = gpu ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'];
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 900000, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message)); page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.text()); });
  await page.setViewport({ width: 1600, height: 800 });
  await page.goto('http://localhost:4319/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.evaluate(() => document.querySelector('#play').click()); await sleep(2500);
  const names = JSON.parse(fs.readFileSync(path.join(outDir, 'assets/models/people/people.json'), 'utf8')).map((e) => e.n);
  const info = await page.evaluate((names) => {
    const g = window.__game;
    cancelAnimationFrame(g.raf); g.raf = 0; g.introT = -1; g.step = () => {}; g.renderFrame = () => {};   // the game's own loop runs on, doing nothing
    for (const el of document.querySelectorAll('body *')) if (el.tagName !== 'CANVAS' && !el.querySelector('canvas')) el.style.visibility = 'hidden';
    const Human = g.peds.find((p) => p.human)?.human.constructor ?? g.player?.human?.constructor;
    if (!Human) return { err: 'no Human class' };
    // an open stretch of the estate lawn, far from the buildings
    const e = g.world.estate, f = e.fenceLine, cx = f.reduce((a, p) => a + p[0], 0) / f.length, cz = f.reduce((a, p) => a + p[1], 0) / f.length;
    const base = { x: cx - 150, z: cz + 40 };
    window.__cast = [];
    const out = [];
    names.forEach((n, i) => {
      for (const row of [0, 1]) {
        Human.nextModel = n;
        const hu = new Human();
        hu.group.position.set(base.x + (i - names.length / 2) * 1.25, 0.06, base.z + row * 4);
        hu.group.rotation.y = row ? -Math.PI / 2 : 0;
        g.scene.add(hu.group);
        window.__cast.push({ hu, speed: row ? 1.4 : 0 });
        if (!row) out.push({ n, got: hu.real?.name, role: hu.real?.root.userData.role });
      }
    });
    window.__castBase = base;
    return { base, out, count: names.length };
  }, names);
  console.log(JSON.stringify(info));
  const shot = async (name, cam, look, frames = 40) => {
    await page.evaluate((cam, look, frames) => {
      const g0 = window.__game; if (g0.raf) { cancelAnimationFrame(g0.raf); g0.raf = 0; }
      const g = window.__game, B = window.__castBase;
      g.world.update(B.x, B.z);
      const H = window.__cast[0].hu.constructor; H.cam.x = B.x + cam[0]; H.cam.z = B.z + cam[2];   // people pose by distance to the camera
      for (let k = 0; k < frames; k++) for (const c of window.__cast) c.hu.animate(1 / 30, c.speed);
      g.camera.position.set(B.x + cam[0], cam[1], B.z + cam[2]); g.camera.fov = 40; g.camera.updateProjectionMatrix();
      g.camera.lookAt(B.x + look[0], look[1], B.z + look[2]);
      g.sun.position.set(B.x + 60, 120, B.z + 90); g.sun.target.position.set(B.x, 0, B.z); g.sun.target.updateMatrixWorld();
      g.camera.updateMatrixWorld();
      g.renderer.info.autoReset = false; g.renderer.info.reset();
      window.__finishOutfits?.(); g.scene.updateMatrixWorld(true);   // the game updates only what it needs each frame (autoUpdate is off)
      g.renderer.render(g.scene, g.camera);
      const p0 = window.__cast[0].hu.group.position;
      const tpose = window.__cast.filter((c) => { let la, lf; c.hu.real.root.traverse((o) => { const k = o.name.replace(/^mixamorig:?/, '').replace(/_\d+$/, ''); if (o.isBone && k === 'LeftArm') la = o; if (o.isBone && k === 'LeftForeArm') lf = o; }); if (!la || !lf) return false; const a = la.getWorldPosition(new la.position.constructor()), b = lf.getWorldPosition(new la.position.constructor()); return b.y - a.y > -0.08; }).map((c) => c.hu.real.name + (c.speed ? ':walk' : ':idle') + ':far' + (+c.hu.farOn) + ':pose' + c.hu.poseNo);
      return { tpose, calls: g.renderer.info.render.calls, cam: g.camera.position.toArray().map(Math.round), p0: p0.toArray().map(Math.round), inScene: window.__cast.filter((c) => c.hu.group.parent === g.scene).length };
    }, cam, look, frames).then((r) => console.log(name, JSON.stringify(r)));
    await page.screenshot({ path: `${shotDir}/${name}.png` });
  };
  const half = names.length * 1.25 / 2;
  await shot('c1_idle_left', [-half / 2, 1.3, 9], [-half / 2, 1.0, 0]);
  await shot('c2_idle_right', [half / 2, 1.3, 9], [half / 2, 1.0, 0]);
  await shot('c3_walk_left', [-half / 2, 1.3, 13], [-half / 2, 1.0, 4], 23);
  await shot('c4_walk_right', [half / 2, 1.3, 13], [half / 2, 1.0, 4], 17);
  console.log('errors', errs.slice(0, 12).join('\n'));
} catch (e) { console.log('TEST FAILED', e); } finally { await browser.close(); server.close(); }
