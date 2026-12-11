// Headless photo tour + walk test of the Parliament estate.
// Usage: node tools/parliament-shots.mjs <outDir> <screenshotDir> [only-shot-name-substring]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const [outDir = 'out', shotDir = 'shots', only = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404).end('nf'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data);
  });
}).listen(4318);

const exe = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({
  executablePath: exe, headless: true,
  protocolTimeout: 600000,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
});
const est = JSON.parse(fs.readFileSync(path.join(outDir, 'estate.json'), 'utf8'));
const [SX, SZ] = est.shift || [0, 0];          // the compact map moves the estate; shot positions are in original coords
const log = [];
const report = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) log.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => log.push('pageerror: ' + e.message));
  await page.setViewport({ width: 1280, height: 720 });
  const t0 = Date.now();
  await page.goto('http://localhost:4318/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 240000 });
  report.loadSeconds = (Date.now() - t0) / 1000;
  await page.evaluate(() => document.querySelector('#play').click());   // the menu's canvas sits over the button
  await sleep(1500);
  report.estate = await page.evaluate(() => {
    const g = window.__game, e = g.world.estate;
    cancelAnimationFrame(g.raf); g.raf = 0; g.__step = g.step; g.step = () => {}; g.renderFrame = () => {};   // we drive the frames ourselves from here
    for (const el of document.querySelectorAll('body *')) if (el.tagName !== 'CANVAS' && !el.querySelector('canvas')) el.style.visibility = 'hidden';
    g.introT = -1;
    return e ? { solids: e.solids.length, ceilings: e.ceilings.length, trees: e.treeSpots.length, zones: e.zones.map((z) => z.name) } : null;
  });

  // still camera shots (game loop stopped, render once)
  const still = async (name, cam, look, fov = 60) => {
    if (only && !name.includes(only)) return;
    cam = [cam[0] + SX, cam[1], cam[2] + SZ]; look = [look[0] + SX, look[1], look[2] + SZ];
    await page.evaluate((cam, look, fov) => {
      const g = window.__game;
      g.world.update(cam[0], cam[2]);
      g.world.estate?.update(g.t);
      g.camera.position.set(cam[0], cam[1], cam[2]);
      g.camera.fov = fov; g.camera.updateProjectionMatrix();
      g.camera.lookAt(look[0], look[1], look[2]);
      g.sun.position.set(cam[0] + 140, 160, cam[2] + 80); g.sun.target.position.set(cam[0], 0, cam[2]); g.sun.target.updateMatrixWorld();
      window.__finishOutfits?.(); g.scene.updateMatrixWorld(true);   // the game updates only what it needs each frame (autoUpdate is off)
      g.renderer.render(g.scene, g.camera);
    }, cam, look, fov);
    await page.screenshot({ path: `${shotDir}/${name}.png` });
  };
  await still('dbg_top_arm', [-1930, 9.3, -465], [-1930.01, 0, -465], 110);
  await still('dbg_top_hall', [-1900, 9.3, -464], [-1900.01, 0, -464], 120);
  await still('p01_aerial_new', [-2060, 150, -300], [-1885, 0, -465]);
  await still('p02_aerial_old', [-1990, 90, -360], [-2083, 5, -470]);
  await still('p03_west_makar', [-2015, 5, -470], [-1972, 9, -465]);
  await still('p04_gyan_dwar', [-1745, 7, -432], [-1794, 10, -457]);
  await still('p05_karma_gaja', [-1960, 6, -600], [-1950, 8, -553]);
  await still('p06_hall_up', [-1912, 1.8, -468], [-1898, 18, -463]);
  await still('p07_hall_level', [-1940, 2.2, -465.5], [-1895, 3, -464]);
  await still('p08_lok_sabha', [-1924.6, 8, -517.5], [-1913.3, 2, -495.2], 70);
  await still('p09_rajya_sabha', [-1930.7, 8, -411.1], [-1917.5, 2, -431.1], 70);
  await still('p10_banyan', [-1869, 2.2, -468], [-1856, 7, -462], 70);
  await still('p11_grounds', [-1700, 12, -420], [-1850, 0, -470]);
  await still('p12_fence_gate', [-1975, 4, -300], [-2000, 2, -345]);

  // walk test: from outside the west (Makar) porch straight in, on foot
  if (!only || only === 'walk') {
    report.walk = await page.evaluate((SX, SZ) => {
      const g = window.__game, pl = g.player;
      if (pl.vehicle) return 'in vehicle';
      pl.x = -2002 + SX; pl.z = -465.4 + SZ; pl.y = 0.08; g.camYaw = 0; g.camPitch = 0.15;
      g.input.keys.add('w');
      return 0;
    }, SX, SZ);
    const path = [];
    for (let k = 0; k < 12; k++) {
      path.push(await page.evaluate(() => { const g = window.__game, pl = g.player; for (let i = 0; i < 60; i++) (g.__step || g.step).call(g, 1 / 30); return [Math.round(pl.x * 10) / 10, Math.round(pl.z * 10) / 10]; }));
    }
    report.rays = await page.evaluate((SX, SZ) => {
      const g = window.__game, T = g.scene.constructor; const THREE = window.__THREE;
      const out = [];
      for (const [x0, z0] of [[-1931, -466.1], [-1935, -465], [-1940, -465.4], [-1925, -465]]) {
        const x = x0 + SX, z = z0 + SZ;
        const rc = new THREE.Raycaster(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0), 0, 10);
        const hits = rc.intersectObjects([g.world.estate.group, g.world.estate.interior].filter(Boolean), true).slice(0, 4).map((h) => [Math.round(h.point.y * 100) / 100, h.object.type, h.object.material?.type, h.object.material?.map ? 'map' : '', h.object.parent === g.world.estate.interior ? 'interior' : h.object.parent === g.world.estate.group ? 'estate' : '?', h.object.visible]);
        out.push({ x, z, hits });
      }
      return out;
    }, SX, SZ);
    report.walk = { path, place: await page.evaluate(() => { window.__game.input.keys.delete('KeyW'); return document.getElementById('place')?.textContent; }) };
    await page.screenshot({ path: `${shotDir}/p13_walk_end.png` });
  }
} catch (e) {
  log.push('TEST FAILED: ' + e.stack);
} finally {
  await browser.close();
  server.close();
}
console.log(JSON.stringify(report, null, 1));
console.log('--- console errors/warnings (' + log.length + ')');
console.log(log.slice(0, 30).join('\n'));
