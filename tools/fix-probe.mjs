// Checks for the 10 Dec QA fixes (hidden Chrome, real GPU):
//  cam   - the 3 C views in a car + on foot (screenshots), reversing into a parked car (camera must stay out of it)
//  smoke - a smoking / burning car seen from the chase camera (no dark smear over the screen)
//  ped   - a person hit at ~50 km/h must not end up inside the car body
//  police- 12 s of shooting stays at 1 star; a kill makes 2; police wait never drops to ~0 on a jump
// Usage: node tools/fix-probe.mjs <outDir> <shotDir> [filter]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'fixshots', filter = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4347);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (k) => !filter || filter.split(',').includes(k);
const res = {};
const fresh = async () => {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4347/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await sleep(5000);
  return { page, errs };
};
const enterCar = async (page) => {
  await page.evaluate(() => { const g = window.__game; g.player.x = g.start0.x; g.player.z = g.start0.z; });
  await page.keyboard.press('KeyE');
  for (let i = 0; i < 40; i++) { await sleep(250); if (await page.evaluate(() => !!window.__game.player.vehicle && !window.__game.boarding)) break; }
  await sleep(400);
};
try {
  if (want('cam')) {
    const { page, errs } = await fresh();
    for (let m = 0; m < 3; m++) { await page.screenshot({ path: `${shotDir}/cam_foot_${m}.png` }); await page.keyboard.press('KeyC'); await sleep(900); }
    await enterCar(page);
    for (let m = 0; m < 3; m++) {
      await page.keyboard.down('KeyW'); await sleep(1800); await page.keyboard.up('KeyW');
      await page.screenshot({ path: `${shotDir}/cam_car_${m}.png` });
      await page.keyboard.press('KeyC'); await sleep(500);
    }
    // back into a parked car: put one 7 m behind, reverse into it, sample whether the camera is inside it
    const inside = await page.evaluate(async () => {
      const g = window.__game, v = g.player.vehicle;
      v.vx = v.vz = 0; v.speed = 0; v.w = 0;
      const o = g.traffic.vehicles.find((c) => c !== v && !c.dead && c.type !== 'heli' && c.type !== 'police' && c.type !== 'bike');
      o.ai = null; o.setDriver(null); o.vx = o.vz = 0; o.speed = 0;
      o.x = v.x - v.dirX * (v.halfL + o.halfL + 2.5); o.z = v.z - v.dirZ * (v.halfL + o.halfL + 2.5); o.h = v.h;
      window.__other = o; return true;
    });
    void inside;
    await page.keyboard.down('KeyS');
    let worst = 0;
    for (let i = 0; i < 24; i++) {
      await sleep(150);
      const r = await page.evaluate(() => {
        const g = window.__game, o = window.__other, cam = g.camera.position;
        const c = Math.cos(o.h), s = Math.sin(o.h), lx = (cam.x - o.x) * c + (cam.z - o.z) * s, lz = -(cam.x - o.x) * s + (cam.z - o.z) * c;
        const top = o.y + (o.group.children[0]?.userData.height ?? 1.6);
        return Math.abs(lx) < o.halfL && Math.abs(lz) < o.halfW && cam.y < top ? 1 : 0;
      });
      worst += r;
      if (i === 12) await page.screenshot({ path: `${shotDir}/cam_reverse_into.png` });
    }
    await page.keyboard.up('KeyS');
    await page.screenshot({ path: `${shotDir}/cam_reverse_after.png` });
    res.cam = { framesCameraInsideOtherCar: worst, errors: errs };
    await page.close();
  }
  if (want('smoke')) {
    const { page, errs } = await fresh();
    await enterCar(page);
    await page.evaluate(() => { const v = window.__game.player.vehicle; v.crashes = 15; });
    await page.keyboard.down('KeyW'); await sleep(2500); await page.keyboard.up('KeyW'); await sleep(1500);
    await page.screenshot({ path: `${shotDir}/smoke_fire_chase.png` });
    await page.evaluate(() => { const v = window.__game.player.vehicle; v.crashes = 12; });
    await sleep(2500);
    await page.screenshot({ path: `${shotDir}/smoke_thick_stopped.png` });
    res.smoke = { errors: errs };
    await page.close();
  }
  if (want('ped')) {
    const { page, errs } = await fresh();
    await enterCar(page);
    await page.keyboard.down('KeyW'); await sleep(3500);
    const r0 = await page.evaluate(() => {
      const g = window.__game, v = g.player.vehicle;
      const p = g.peds.find((q) => q.down === 0 && !q.dead && !q.task && q.human.group.visible) || g.peds.find((q) => q.down === 0 && !q.dead);
      p.x = v.x + v.dirX * 14; p.z = v.z + v.dirZ * 14; p.vx = p.vz = 0;
      window.__ped = p; return { kmh: Math.round(Math.hypot(v.vx, v.vz) * 3.6) };
    });
    let inside = 0, hit = false, maxIn = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(60);
      const r = await page.evaluate(() => {
        const g = window.__game, v = g.player.vehicle, p = window.__ped;
        const c = Math.cos(v.h), s = Math.sin(v.h), lx = (p.x - v.x) * c + (p.z - v.z) * s, lz = -(p.x - v.x) * s + (p.z - v.z) * c;
        const top = v.y + (v.group.children[0]?.userData.height ?? 1.6);
        const pen = Math.min(v.halfL - Math.abs(lx), v.halfW - Math.abs(lz));
        return { down: p.down > 0, in: pen > 0.05 && p.y < top - 0.2, pen };
      });
      if (r.down) hit = true;
      if (r.in) { inside++; maxIn = Math.max(maxIn, r.pen); }
      if (i === 6) await page.screenshot({ path: `${shotDir}/ped_hit_a.png` });
      if (i === 14) await page.screenshot({ path: `${shotDir}/ped_hit_b.png` });
    }
    await page.keyboard.up('KeyW');
    res.ped = { ...r0, hit, samplesInsideCar: inside, maxPenetrationM: +maxIn.toFixed(2), errors: errs };
    await page.close();
  }
  if (want('police')) {
    const { page, errs } = await fresh();
    const log = [];
    await page.evaluate(() => window.__game.police.playTime = 0);
    for (let i = 0; i < 12; i++) {
      await page.evaluate(() => { const g = window.__game; g.onShot(g.player.x, g.player.z); });
      await sleep(1000);
      log.push(await page.evaluate(() => ({ s: window.__game.police.stars, wait: Math.round(window.__game.police.respondT) })));
    }
    const kill = [];
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => { const g = window.__game; g.onKill('ped', g.player.x, g.player.z); });
      kill.push(await page.evaluate(() => ({ s: window.__game.police.stars, wait: Math.round(window.__game.police.respondT) })));
      await sleep(i === 0 ? 2000 : 6500);
    }
    await page.evaluate(() => { const g = window.__game; g.onKill('cop', g.player.x, g.player.z); });
    kill.push(await page.evaluate(() => ({ s: window.__game.police.stars, wait: Math.round(window.__game.police.respondT) })));
    res.police = { shooting12s: log.map((l) => `${l.s}*/${l.wait}s`).join(' '), kills: kill.map((l) => `${l.s}*/${l.wait}s`).join(' '), errors: errs };
    await page.close();
  }
} finally { console.log(JSON.stringify(res, null, 1)); await browser.close(); server.close(); }
