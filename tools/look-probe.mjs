// Close-up look at drivers: a delivery scooter rider, a police car driver, a cop on foot. Hidden Chrome, real GPU.
// Usage: node tools/look-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'lookshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4340);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4340/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await sleep(4000);
  // spawn the subject a few metres in front of the player, stop the world, put the camera on it
  const shot = async (name, kind, livery, side) => {
    const info = await page.evaluate((kind, livery, side) => {
      const g = window.__game, pl = g.player;
      cancelAnimationFrame(g.raf); g.raf = 0;
      const tr = g.traffic;
      let v = tr.vehicles.find((x) => !x.dead && x.type === kind && (!livery || x.livery === livery) && x.driver && x.driver !== 'player');
      if (!v) v = tr.spawnOne(pl.x, pl.z, 20, 80, kind);
      if (!v) return { err: 'no vehicle' };
      if (livery && v.livery !== livery) v.setLivery(livery);
      if (kind === 'police') v.crewDress = 'police';
      v.driver = kind === 'police' ? 'police' : 'ai';
      if (window.__last && window.__last !== v) { window.__last.x += 400; window.__last.group.position.x += 400; }
      window.__last = v;
      v.ai = null; v.vx = v.vz = v.w = v.speed = 0;
      v.x = pl.x + 6; v.z = pl.z; v.h = Math.PI / 2; v.y = g.world.heightAt(v.x, v.z, 0);
      g.camYaw = Math.atan2(v.z - pl.z, v.x - pl.x);
      v.constructor.cam.x = v.x; v.constructor.cam.z = v.z;
      for (let i = 0; i < 4; i++) v.sync(g.t + i * 0.02);
      const c = g.camera, cx = Math.cos(v.h), sz = Math.sin(v.h);
      // side view at head height, 3.2 m off the driver's side
      const s = side;
      c.position.set(v.x - sz * 3.4 * s + cx * 0.6, v.y + 1.5, v.z + cx * 3.4 * s + sz * 0.6);
      c.lookAt(v.x, v.y + 1.0, v.z);
      v.group.updateMatrixWorld(true);
      g.renderer.render(g.scene, c);
      return { type: v.type, livery: v.livery, dress: v.crewDress, real: !!v.realModel, name: v.name, rider: v.rider.visible, far: v.farDriver?.visible ?? null, seat: v.seat?.visible ?? null, kids: v.group.children.filter((o) => o.visible).map((o) => o.type + ':' + (o.name || '')).join(',') };
    }, kind, livery, side);
    await page.screenshot({ path: `${shotDir}/${name}.png` });
    return info;
  };
  console.log('zomato', JSON.stringify(await shot('l1_zomato', 'bike', 'zomato', 1)));
  console.log('swiggy', JSON.stringify(await shot('l2_swiggy', 'bike', 'swiggy', -1)));
  console.log('police', JSON.stringify(await shot('l3_police', 'police', null, -1)));
  console.log('errors', JSON.stringify(errs.slice(0, 5)));
} finally { await browser.close(); server.close(); }
