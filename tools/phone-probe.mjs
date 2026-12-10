// Phone layout (portrait + landscape: on foot, driving, flying) and an RPG hit on a car. Hidden Chrome.
// Usage: node tools/phone-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'lookshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4345);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const out = {};
  for (const [W, H, tag] of [[390, 844, 'portrait'], [844, 390, 'landscape']]) {
    const m = await browser.newPage(); const errs = [];
    m.on('pageerror', (e) => errs.push(e.message));
    await m.emulate({ viewport: { width: W, height: H, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
    await m.goto('http://localhost:4345/', { waitUntil: 'load' }); await m.waitForSelector('#play', { timeout: 300000 });
    await m.tap('#play'); await sleep(6000);
    // overlap check: visible HUD boxes vs visible touch buttons / stick
    const overlaps = () => m.evaluate(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 2 && r.height > 2 && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0' ? r : null; };
      const hud = ['#minimap', '#bars', '#speedo', '#topbar', '#wpanel', '#place', '#hint'].map((s) => [s, document.querySelector(s)]).filter(([, e]) => e && vis(e));
      const btns = [...document.querySelectorAll('#tbtns button, #tbtns .tb, #stick')].filter((e) => vis(e));
      const res = [];
      for (const [s, e] of hud) { const a = vis(e); for (const b of btns) { const r = vis(b); const ix = Math.min(a.right, r.right) - Math.max(a.left, r.left), iy = Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top); if (ix > 4 && iy > 4) res.push(`${s} x ${b.id || b.textContent.trim()}`); } }
      for (let i = 0; i < hud.length; i++) for (let j = i + 1; j < hud.length; j++) { const a = vis(hud[i][1]), r = vis(hud[j][1]); const ix = Math.min(a.right, r.right) - Math.max(a.left, r.left), iy = Math.min(a.bottom, r.bottom) - Math.max(a.top, r.top); if (ix > 4 && iy > 4) res.push(`${hud[i][0]} x ${hud[j][0]}`); }
      const off = btns.filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.top < 0 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1; }).map((b) => b.id || b.textContent.trim());
      return { overlaps: res, offscreen: off, buttons: btns.map((b) => b.id || b.textContent.trim()) };
    });
    out[tag + '_foot'] = await overlaps();
    await m.screenshot({ path: `${shotDir}/${tag}_foot.png` });
    await m.evaluate(() => { const g = window.__game; const v = g.nearestVehicle(30) ?? g.traffic.vehicles.find((q) => q.type === 'car'); g.enterVehicle(v); });
    await sleep(2500);
    out[tag + '_car'] = await overlaps();
    await m.screenshot({ path: `${shotDir}/${tag}_car.png` });
    await m.evaluate(() => { const g = window.__game; g.exitVehicle(); const h = g.traffic.vehicles.find((q) => q.type === 'heli'); g.enterVehicle(h); });
    await sleep(2500);
    out[tag + '_heli'] = await overlaps();
    await m.screenshot({ path: `${shotDir}/${tag}_heli.png` });
    out[tag + '_errors'] = errs.slice(0, 4);
    await m.close();
  }
  // RPG straight at a parked car
  const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 720 });
  await p.goto('http://localhost:4345/', { waitUntil: 'load' }); await p.waitForSelector('#play', { timeout: 300000 });
  await p.click('#play'); await sleep(4000);
  out.rpg = await p.evaluate(async () => {
    const g = window.__game, pl = g.player, A = g.arsenal;
    g.police.addStar = () => {}; g.crime = () => {};
    const v = g.traffic.vehicles.find((q) => q.type === 'car' && !q.dead && q.driver !== 'player');
    v.ai = null; v.vx = v.vz = v.w = v.speed = 0;
    v.x = pl.x + Math.cos(pl.h) * 25; v.z = pl.z + Math.sin(pl.h) * 25; v.y = 0.08;
    const before = { hp: v.hp, wrecked: v.wrecked };
    const T = window.THREE ?? null;
    // a rocket from the player straight at the car's middle
    const dx = v.x - pl.x, dz = v.z - pl.z, d = Math.hypot(dx, dz);
    A.rockets.push({ mesh: new (A.rockets.constructor === Array ? Object : Object)(), x: pl.x + dx / d, y: 1.2, z: pl.z + dz / d, vx: (dx / d) * 55, vy: -0.4, vz: (dz / d) * 55, t: 0 });
    const r = A.rockets[A.rockets.length - 1]; r.mesh = { position: { set() {} }, rotation: { set() {} } };
    const scene = A.scene, rem = scene.remove.bind(scene); scene.remove = (o) => (o && o.isObject3D ? rem(o) : scene);
    for (let i = 0; i < 90; i++) g.step(1 / 60);
    return { before, wrecked: v.wrecked, burn: v.burnT, hp: Math.round(v.hp) };
  });
  console.log(JSON.stringify(out, null, 1));
} finally { await browser.close(); server.close(); }
