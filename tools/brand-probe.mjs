// Brand check: Ola / Uber cabs and Zomato / Swiggy / Rapido riders from several angles, close up. Hidden Chrome.
// Usage: node tools/brand-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'lookshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4363);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4363/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await sleep(4000);
  const subject = async (kind, livery, file) => page.evaluate((kind, livery, file) => {
    const g = window.__game, pl = g.player, { Vehicle, forceModel } = window.__dbg;
    cancelAnimationFrame(g.raf); g.raf = 0;
    if (window.__last) { g.scene.remove(window.__last.group); }
    for (const o of g.traffic.vehicles) if (Math.hypot(o.x - pl.x, o.z - pl.z) < 25) o.group.visible = false;
    if (file) forceModel(file);
    const v = new Vehicle(kind); v.setLivery(livery); v.driver = 'ai';
    v.x = pl.x + Math.cos(g.camYaw) * 7; v.z = pl.z + Math.sin(g.camYaw) * 7; v.h = g.camYaw + Math.PI / 2; v.y = g.world.heightAt(v.x, v.z, 0);
    g.scene.add(v.group); window.__last = v;
    v.constructor.cam.x = v.x; v.constructor.cam.z = v.z;
    for (let i = 0; i < 4; i++) v.sync(g.t + i * 0.02);
    return v.model;
  }, kind, livery, file);
  const view = async (name, az, dist, hgt, look) => {
    await page.evaluate((az, dist, hgt, look) => {
      const g = window.__game, v = window.__last, c = g.camera, a = v.h + az;
      c.position.set(v.x + Math.cos(a) * dist, v.y + hgt, v.z + Math.sin(a) * dist); c.lookAt(v.x, v.y + look, v.z);
      v.constructor.cam.x = c.position.x; v.constructor.cam.z = c.position.z; v.sync(g.t + 0.1);
      g.renderer.render(g.scene, c);
    }, az, dist, hgt, look);
    await page.screenshot({ path: `${shotDir}/${name}.png` });
  };
  for (const [kind, liv, file] of [['car', 'ola', 'ciaz'], ['car', 'uber', 'wagonr'], ['bike', 'zomato'], ['bike', 'swiggy'], ['bike', 'rapido']]) {
    const m = await subject(kind, liv, file);
    const car = kind === 'car';
    await view(`${liv}_side`, Math.PI / 2, car ? 5 : 3.2, car ? 1.3 : 1.2, car ? 0.8 : 1.0);
    await view(`${liv}_rear`, Math.PI + 0.7, car ? 5.5 : 3.0, car ? 1.6 : 1.5, car ? 0.8 : 1.1);
    await view(`${liv}_front`, 0.6, car ? 5.5 : 2.6, car ? 1.5 : 1.5, car ? 0.8 : 1.2);
    console.log(liv, m);
  }
  console.log('errors', JSON.stringify(errs.slice(0, 5)));
} finally { await browser.close(); server.close(); }
