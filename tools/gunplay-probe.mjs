// Weapon handling QA: every weapon type through draw, walk, sprint, aim, fire, partial + empty reload, switch while
// moving, holster. Logs every frame (hands vs their targets, gun snaps, ammo) and saves a contact sheet per weapon.
//   node tools/gunplay-probe.mjs <outDir=out> <shotDir> [weapons, e.g. pistol,ak]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'gunplay', only = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4352);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const KEYS = { pistol: 'Digit1', uzi: 'Digit6', ak: 'Digit2', m416: 'Digit8', shotgun: 'Digit7', sniper: 'Digit3', minigun: 'Digit9', rpg: 'Digit4' };
const AUTO = { uzi: 1, ak: 1, m416: 1, minigun: 1 };
const list = only ? only.split(',') : Object.keys(KEYS);
const res = {};
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 960, height: 540 });
  await page.goto('http://localhost:4352/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await sleep(5000);
  await page.evaluate(() => {
    const g = window.__game, pl = g.player;
    g.crime = () => {}; g.police.addStar = () => {};
    // open road, facing along it, close camera
    const car = g.traffic.vehicles.filter((v) => !v.dead && v.type !== 'heli').sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
    pl.x = car.x + Math.cos(car.h) * 12 - Math.sin(car.h) * 1.5; pl.z = car.z + Math.sin(car.h) * 12 + Math.cos(car.h) * 1.5; pl.h = car.h; g.camYaw = car.h + 0.35; g.camPitch = 0.1;
    g.camMode = 2;
    // screenshots from a 3/4 front-right view (render only: the game's own camera and aim are untouched)
    const R = g.renderer, render = R.render.bind(R);
    R.render = (sc, cam) => {
      if (!window.__side || cam !== g.camera) return render(sc, cam);
      const p0 = cam.position.clone(), q0 = cam.quaternion.clone(), f0 = cam.fov, p = g.player;
      const fx = Math.cos(p.h), fz = Math.sin(p.h), rx = -fz, rz = fx;
      cam.position.set(p.x + rx * 1.5 + fx * 1.6, p.y + 1.5, p.z + rz * 1.5 + fz * 1.6);
      cam.lookAt(p.x + fx * 0.25, p.y + 1.15, p.z + fz * 0.25); cam.fov = 50; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      render(sc, cam);
      cam.position.copy(p0); cam.quaternion.copy(q0); cam.fov = f0; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    };
    // per-frame log
    window.__log = [];
    const V = g.camera.position.constructor;
    const f = () => {
      const a = g.arsenal, p = g.player, A = g.arms, gp = a.gun.position;
      const e = { t: +g.t.toFixed(3), id: a.current, ph: a.phase, dk: +a.drawK.toFixed(3), rl: +a.reloadT.toFixed(3), ammo: a.current ? a.ammo[a.current] : -1,
        gx: gp.x - p.x, gy: gp.y - p.y, gz: gp.z - p.z, vis: a.gun.visible && a.gun.children.some((c) => c.visible), aim: +g.aimK.toFixed(2), sp: +p.speed.toFixed(2) };
      if (A && g.dbgPose) {
        e.lw = +g.dbgPose.lw.toFixed(2);
        if (A.lhand) e.lgap = +A.lhand.getWorldPosition(new V()).distanceTo(g.dbgPose.lh).toFixed(3);
        e.rgap = +A.hand.getWorldPosition(new V()).distanceTo(g.dbgPose.rh).toFixed(3);
      }
      if (window.__tp > 0) { e.tp = 1; window.__tp--; }
      e.st = window.__step || '';
      window.__log.push(e);
      requestAnimationFrame(f);
    };
    f();
  });
  const step = (n) => page.evaluate((n) => { window.__step = n; }, n);
  const shot = async (id, tag) => {
    await step(tag + '+');
    await page.evaluate(() => { window.__side = true; }); await sleep(35);
    await page.screenshot({ path: `${shotDir}/${id}_${tag}.png` });
    await page.evaluate(() => { window.__side = false; });
  };
  const setAmmo = (id, n) => page.evaluate((id, n) => { window.__game.arsenal.ammo[id] = n; }, id, n);
  const ammo = (id) => page.evaluate((id) => window.__game.arsenal.ammo[id], id);
  const turn = () => page.evaluate(() => { const g = window.__game; g.player.h += Math.PI; g.camYaw = g.player.h + 0.35; window.__tp = 3; });
  for (const id of list) {
    const out = { id };
    await page.evaluate(() => { window.__log.length = 0; });
    // draw from empty hands
    await page.keyboard.press('Digit0'); await sleep(900);
    await page.keyboard.press(KEYS[id]); await sleep(130); await shot(id, '1draw');
    await sleep(900); await shot(id, '2idle');
    // walk, sprint
    await page.keyboard.down('KeyW'); await page.keyboard.down('AltLeft'); await sleep(900); await shot(id, '3walk');
    await page.keyboard.up('AltLeft'); await page.keyboard.down('ShiftLeft'); await sleep(1300); await shot(id, '4sprint');
    await page.keyboard.up('ShiftLeft'); await page.keyboard.up('KeyW'); await sleep(500);
    await turn(); await sleep(300);
    // aim, fire
    await page.mouse.move(480, 270); await page.mouse.down({ button: 'right' }); await sleep(700); await shot(id, '5aim');
    if (AUTO[id]) { await page.mouse.down(); await sleep(id === 'minigun' ? 1100 : 380); await shot(id, '6fire'); await page.mouse.up(); }
    else { for (let i = 0; i < 2; i++) { await page.mouse.down(); await sleep(40); await page.mouse.up(); await sleep(id === 'shotgun' ? 820 : 300); } await page.mouse.down(); await sleep(40); await page.mouse.up(); await sleep(45); await shot(id, '6fire'); }
    await sleep(400);
    // aim while moving (strafe)
    await page.keyboard.down('KeyD'); await sleep(600); await shot(id, '7strafe'); await page.keyboard.up('KeyD');
    await page.mouse.up({ button: 'right' }); await sleep(500);
    // partial reload, then an empty one
    if (id !== 'rpg') {
      const mag = await page.evaluate((id) => window.__game.arsenal.constructor && { pistol: 15, uzi: 32, ak: 30, m416: 30, shotgun: 6, sniper: 10, minigun: 300 }[id], id);
      await setAmmo(id, Math.max(1, mag - 3)); await sleep(100);
      await page.keyboard.press('KeyR'); await sleep(id === 'shotgun' ? 500 : 450); await shot(id, '8reload');
      await sleep(4500);
      out.partialReloadAmmo = await ammo(id);
    }
    await setAmmo(id, 0); await sleep(80);
    await page.keyboard.press('KeyR'); await sleep(id === 'shotgun' ? 700 : id === 'rpg' ? 900 : 1150); await shot(id, '9reloadEmpty');
    await sleep(5000);
    out.emptyReloadAmmo = await ammo(id);
    // switch while walking: to the pistol (or the AK from the pistol)
    await page.keyboard.down('KeyW'); await sleep(400);
    await page.keyboard.press(id === 'pistol' ? 'Digit2' : 'Digit1'); await sleep(140); await shot(id, 'Aswitch');
    await sleep(1000); await page.keyboard.up('KeyW'); await sleep(300);
    await page.keyboard.press('Digit0'); await sleep(1000);
    const log = await page.evaluate(() => window.__log.splice(0));
    // analysis
    const snapEv = [];
    let snaps = 0, worst = 0, lmax = 0, rmax = 0, l95 = [], r95 = [];
    for (let i = 1; i < log.length; i++) {
      const a = log[i - 1], b = log[i];
      if (a.vis && b.vis && a.id === b.id && a.id && !b.tp && !a.tp) {
        const j = Math.hypot(b.gx - a.gx, b.gy - a.gy, b.gz - a.gz) / Math.max(1, Math.round((b.t - a.t) * 60));
        if (j > worst) worst = j;
        if (j > 0.12) { snaps++; if (snapEv.length < 8) snapEv.push(`${a.ph}/${b.ph} dk ${a.dk}->${b.dk} rl ${a.rl}->${b.rl} aim ${a.aim}->${b.aim} sp ${b.sp} jump ${j.toFixed(2)} dt ${(b.t - a.t).toFixed(3)} after ${b.st}`); }
      }
      if (b.lw > 0.9 && b.lgap != null) { l95.push(b.lgap); lmax = Math.max(lmax, b.lgap); }
      if (b.rgap != null && b.vis) { r95.push(b.rgap); rmax = Math.max(rmax, b.rgap); }
    }
    const p95 = (v) => (v.sort((x, y) => x - y), v.length ? +v[Math.floor(v.length * 0.95)].toFixed(3) : null);
    Object.assign(out, { frames: log.length, snapsOver12cmPerFrame: snaps, worstJumpM: +worst.toFixed(3), leftGap95: p95(l95), leftGapMax: +lmax.toFixed(3), rightGap95: p95(r95), rightGapMax: +rmax.toFixed(3),
      phases: [...new Set(log.map((e) => e.ph))].join(','), snapEv, maxAmmoSeen: Math.max(...log.filter((e) => e.id === id).map((e) => e.ammo)) });
    res[id] = out;
  }
  // shotgun: a shell reload cut short by firing keeps the shells already in; a rifle reload cut short by a switch
  // before the new mag is in keeps the old count
  {
    await page.keyboard.press('Digit7'); await sleep(900);
    await setAmmo('shotgun', 2); await page.keyboard.press('KeyR'); await sleep(1050);
    const mid = await ammo('shotgun');
    await page.mouse.down(); await sleep(40); await page.mouse.up(); await sleep(300);
    const after = await ammo('shotgun'), still = await page.evaluate(() => window.__game.arsenal.reloadT > 0);
    res.shotgunInterrupt = { before: 2, loadedBeforeShot: mid, afterShot: after, stillReloading: still };
    await page.keyboard.press('Digit2'); await sleep(1300);
    await setAmmo('ak', 7); await page.keyboard.press('KeyR'); await sleep(500);
    await page.keyboard.press('Digit1'); await sleep(1200);
    res.rifleSwitchMidReload = { akAmmoAfter: await ammo('ak'), now: await page.evaluate(() => window.__game.arsenal.current) };
    // quick changes of mind: 1 then 2 then 1 inside half a second
    await page.keyboard.press('Digit2'); await sleep(120); await page.keyboard.press('Digit1'); await sleep(120); await page.keyboard.press('Digit2'); await sleep(1500);
    res.rapidSwitch = { ends: await page.evaluate(() => window.__game.arsenal.current) };
  }
  res.errors = errs;
  console.log(JSON.stringify(res, null, 1));
} finally { await browser.close(); server.close(); }
