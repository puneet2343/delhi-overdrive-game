// Weapons check (hidden Chrome, real GPU): every gun held + aimed (is the model the right way round?), the
// weapon wheel (hold Tab, scroll), sniper scope zoom, shotgun / minigun on a person, sticky bomb on a car + K.
// Usage: node tools/weapon-probe.mjs <outDir> <shotDir> [filter: guns,wheel,sniper,shotgun,minigun,sticky,speed]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'wpnshots', filter = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4349);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (k) => !filter || filter.split(',').includes(k);
const res = {};
const fresh = async () => {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error' || /gun failed/.test(m.text())) errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4349/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play'); await sleep(5000);
  // face along the road (away from the fence) so shots have room
  await page.evaluate(() => { const g = window.__game; g.camYaw = g.player.h; });
  return { page, errs };
};
const aimDown = async (page) => { await page.mouse.move(640, 360); await page.mouse.down({ button: 'right' }); await sleep(700); };
const aimUp = async (page) => { await page.mouse.up({ button: 'right' }); await sleep(200); };
// a person standing `d` m in front of the camera, on the crosshair line
const pedAhead = (page, d) => page.evaluate((d) => {
  const g = window.__game, pl = g.player, c = Math.cos(g.camYaw), s = Math.sin(g.camYaw);
  const p = g.peds.find((q) => q.down === 0 && !q.dead && !q.task && q.human.group.visible) || g.peds.find((q) => q.down === 0 && !q.dead);
  p.x = pl.x + c * d; p.z = pl.z + s * d; p.vx = p.vz = 0; p.pauseT = 5; window.__ped = p;
  window.__dlog = []; const o = p.damage.bind(p); p.damage = (...a) => { window.__dlog.push(Math.round(a[0]) + '@hp' + Math.round(p.hp)); return o(...a); };
  return true;
}, d);
try {
  if (want('guns')) {
    const { page, errs } = await fresh();
    const keys = [['Digit1', 'pistol'], ['Digit6', 'uzi'], ['Digit7', 'shotgun'], ['Digit2', 'ak'], ['Digit8', 'm416'], ['Digit3', 'sniper'], ['Digit9', 'minigun'], ['Digit4', 'rpg'], ['Digit5', 'grenade'], ['Digit5', 'sticky']];
    const got = [];
    for (const [k, id] of keys) {
      await page.keyboard.press(k); await sleep(400);
      got.push(await page.evaluate(() => window.__game.arsenal.current + (window.__game.wheelOn ? '(wheel)' : '') + (window.__game.downT >= 0 ? '(down)' : '')));
      // side view of the hold: turn the camera 70 deg so the gun shows in profile
      await page.evaluate(() => { const g = window.__game; g.camYaw = g.player.h - 1.2; });
      await sleep(500);
      await page.screenshot({ path: `${shotDir}/gun_${id}_side.png` });
      await page.evaluate(() => { const g = window.__game; g.camYaw = g.player.h; });
      if (id !== 'sniper') { await aimDown(page); await page.screenshot({ path: `${shotDir}/gun_${id}_aim.png` }); await aimUp(page); }
    }
    res.guns = { selected: got.join(','), errors: errs };
    await page.close();
  }
  if (want('aimcam')) {
    // camera framing for every weapon on the open road: carried (hip), aimed, aimed + firing
    const { page, errs } = await fresh();
    await page.evaluate(() => {
      const g = window.__game, pl = g.player;
      const car = g.traffic.vehicles.filter((v) => !v.dead && v.type !== 'heli').sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
      pl.x = car.x + Math.cos(car.h) * 9 - Math.sin(car.h) * 1.5; pl.z = car.z + Math.sin(car.h) * 9 + Math.cos(car.h) * 1.5; pl.h = car.h; g.camYaw = car.h; g.camPitch = 0.12;
    });
    await sleep(1200);
    const ids = [['Digit1', 'pistol'], ['Digit6', 'uzi'], ['Digit7', 'shotgun'], ['Digit2', 'ak'], ['Digit8', 'm416'], ['Digit3', 'sniper'], ['Digit9', 'minigun'], ['Digit4', 'rpg'], ['Digit5', 'grenade']];
    const pitch = [];
    const P = async (tag) => pitch.push(tag + ':' + (await page.evaluate(() => { const g = window.__game; return `${g.camPitch.toFixed(2)}/${(g.kickAcc ?? 0).toFixed(2)}/${document.pointerLockElement ? 'L' : 'u'}`; })));
    for (const [k, id] of ids) {
      await page.keyboard.press(k); await sleep(900);
      await P(id + '-hip');
      await page.screenshot({ path: `${shotDir}/cam_${id}_0hip.png` });
      await page.mouse.move(640, 360); await page.mouse.down({ button: 'right' }); await sleep(900);
      await P(id + '-aim');
      await page.screenshot({ path: `${shotDir}/cam_${id}_1aim.png` });
      if (id !== 'grenade') { await page.mouse.down({ button: 'left' }); await sleep(id === 'minigun' ? 900 : 120); await page.screenshot({ path: `${shotDir}/cam_${id}_2fire.png` }); await page.mouse.up({ button: 'left' }); await P(id + '-fire'); }
      await page.mouse.up({ button: 'right' }); await sleep(500);
      await P(id + '-up');
    }
    res.aimcam = { pitch: pitch.join(' '), errors: errs };
    await page.close();
  }
  if (want('wheel')) {
    const { page, errs } = await fresh();
    const cur = () => page.evaluate(() => window.__game.arsenal.current);
    const on = () => page.evaluate(() => window.__game.wheelOn);
    const lit = () => page.evaluate(() => document.querySelector('#wwheel .nm')?.textContent);
    // 1) hold Tab, scroll 3 steps, let go = take it
    await page.keyboard.down('Tab'); await sleep(300);
    const open = await on();
    for (let i = 0; i < 3; i++) { await page.mouse.wheel({ deltaY: 100 }); await sleep(120); }
    await page.screenshot({ path: `${shotDir}/wheel_open.png` });
    const pick = await lit();
    await page.keyboard.up('Tab'); await sleep(300);
    const holdTab = { open, pick, took: await cur(), closed: !(await on()) };
    // 2) tap T = stays open; flick the mouse right, click = take it (and the click does not fire)
    await page.keyboard.press('KeyT'); await sleep(400);
    const stays = await on();
    await page.mouse.move(640, 360); await sleep(50);
    for (let i = 1; i <= 6; i++) { await page.mouse.move(640, 360 - i * 25); await sleep(30); }   // up = Fists
    await sleep(200);
    const pick2 = await lit();
    await page.screenshot({ path: `${shotDir}/wheel_mouse.png` });
    const shots0 = await page.evaluate(() => window.__game.arsenal.shots);
    await page.mouse.down(); await sleep(250); await page.mouse.up(); await sleep(300);
    const tapT = { stays, pick: pick2, took: await cur(), closed: !(await on()), firedByClick: (await page.evaluate(() => window.__game.arsenal.shots)) - shots0 };
    // 3) tap T, tap T again = closes, keeps the pick; 4) number key while open = that weapon
    await page.keyboard.press('KeyT'); await sleep(300); await page.keyboard.press('KeyT'); await sleep(300);
    const tTwice = { closed: !(await on()), took: await cur() };
    await page.keyboard.press('KeyT'); await sleep(300); await page.keyboard.press('Digit9'); await sleep(300);
    const numKey = { closed: !(await on()), took: await cur() };
    // 5) hold T + point down-left, let go
    await page.keyboard.down('KeyT'); await sleep(350);
    for (let i = 1; i <= 6; i++) { await page.mouse.move(640, 360 + i * 25); await sleep(30); }   // down = RPG
    await sleep(150); const pick5 = await lit();
    await page.keyboard.up('KeyT'); await sleep(300);
    const holdT = { pick: pick5, took: await cur(), closed: !(await on()) };
    res.wheel = { holdTab, tapT, tTwice, numKey, holdT, errors: errs };
    await page.close();
  }
  if (want('touchwheel')) {
    // phone: WEAPON button opens the wheel, tap a picture = take it
    const page = await browser.newPage(); const errs = [];
    page.on('pageerror', (e) => errs.push(String(e)));
    await page.emulate({ viewport: { width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
    await page.goto("http://localhost:4349/", { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
    await page.tap('#play'); await sleep(5000);
    await page.tap('[data-k="wpn"]'); await sleep(400);
    const open = await page.evaluate(() => window.__game.wheelOn);
    await page.screenshot({ path: `${shotDir}/touch_wheel.png` });
    const box = await page.evaluate(() => { const r = document.querySelector('#wwheel .ic[data-i="5"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.touchscreen.tap(box.x, box.y); await sleep(400);
    const took = await page.evaluate(() => window.__game.arsenal.current);
    res.touchwheel = { open, took, closed: !(await page.evaluate(() => window.__game.wheelOn)), errors: errs };
    await page.close();
  }
  if (want('sniper')) {
    const { page, errs } = await fresh();
    await page.keyboard.press('Digit3'); await sleep(300);
    // impact: a person 40 m away
    await page.evaluate(() => { window.__game.arsenal.ammo.sniper = 10; window.__game.arsenal.scopeFov = 11; });
    // (no aiming first: people who see a gun pointed at them run off before the shot)
    await pedAhead(page, 40); await sleep(100);
    const before = await page.evaluate(() => { const g = window.__game, p = window.__ped; p.speed = 0; p.curSpd = 0; const dx = p.x - g.camPivot.x, dz = p.z - g.camPivot.z /* the aim ray runs through the camera pivot */; g.camYaw = Math.atan2(dz, dx); g.camPitch = 0.02; return { x: p.x, z: p.z }; });
    // fire one sniper round straight at the chest (tests the hit itself, not mouse aiming)
    await page.evaluate(() => {
      const g = window.__game, a = g.arsenal, p = window.__ped, o = g.camera.position.clone();
      const d = o.clone(); d.set(p.x - o.x, p.y + 1.2 - o.y, p.z - o.z).normalize();
      a.bullet('sniper', o.clone(), o, d, true);
    });
    await sleep(900);
    const after = await page.evaluate(() => ({ x: window.__ped.x, z: window.__ped.z, down: window.__ped.down > 0, hp: window.__ped.hp }));
    await page.screenshot({ path: `${shotDir}/sniper_hit.png` });
    await aimDown(page); await sleep(500);
    const f0 = await page.evaluate(() => Math.round(window.__game.camera.fov * 10) / 10);
    await page.screenshot({ path: `${shotDir}/sniper_scope_11.png` });
    for (let i = 0; i < 6; i++) { await page.mouse.wheel({ deltaY: -100 }); await sleep(60); }
    await sleep(600);
    const fIn = await page.evaluate(() => Math.round(window.__game.camera.fov * 10) / 10);
    await page.screenshot({ path: `${shotDir}/sniper_scope_in.png` });
    for (let i = 0; i < 12; i++) { await page.mouse.wheel({ deltaY: 100 }); await sleep(60); }
    await sleep(600);
    const fOut = await page.evaluate(() => Math.round(window.__game.camera.fov * 10) / 10);
    await page.screenshot({ path: `${shotDir}/sniper_scope_out.png` });
    // 10 quick shots: time between them
    const shots0 = await page.evaluate(() => window.__game.arsenal.shots); const t0 = Date.now();
    for (let i = 0; i < 10; i++) { await page.mouse.down({ button: 'left' }); await sleep(40); await page.mouse.up({ button: 'left' }); await sleep(360); }
    const fired = (await page.evaluate(() => window.__game.arsenal.shots)) - shots0;
    await aimUp(page);
    res.sniper = { fovStart: f0, fovZoomIn: fIn, fovZoomOut: fOut, fired10in: `${fired} shots / ${((Date.now() - t0) / 1000).toFixed(1)} s`, pedThrownM: +Math.hypot(after.x - before.x, after.z - before.z).toFixed(1), pedDown: after.down, pedHp: after.hp, dmgLog: await page.evaluate(() => window.__dlog.join(' ')), errors: errs };
    await page.close();
  }
  if (want('shotgun') || want('minigun')) {
    const { page, errs } = await fresh();
    const out = {};
    for (const [k, id] of [['Digit7', 'shotgun'], ['Digit9', 'minigun']]) {
      if (!want(id)) continue;
      await page.keyboard.press(k); await sleep(300);
      await pedAhead(page, 7); await sleep(200);
      await aimDown(page);
      // put the crosshair (camera centre line) on the chest: a few small corrections, the camera settles in between
      for (let k = 0; k < 8; k++) {
        await page.evaluate(() => {
          const g = window.__game, p = window.__ped, c = g.camera.position, f = g.camera.getWorldDirection(c.clone());
          const tx = p.x - c.x, ty = p.y + 1.25 - c.y, tz = p.z - c.z;
          const dy = Math.atan2(tz, tx) - Math.atan2(f.z, f.x);
          g.camYaw += Math.atan2(Math.sin(dy), Math.cos(dy));
          g.camPitch -= Math.atan2(ty, Math.hypot(tx, tz)) - Math.asin(f.y);
        });
        await sleep(90);
      }
      const s0 = await page.evaluate(() => window.__game.arsenal.shots);
      await page.mouse.down({ button: 'left' }); await sleep(id === 'minigun' ? 1500 : 60);
      await page.screenshot({ path: `${shotDir}/${id}_firing.png` });
      await page.mouse.up({ button: 'left' }); await sleep(800);
      const r = await page.evaluate(() => ({ down: window.__ped.down > 0, hp: Math.round(window.__ped.hp), spin: +window.__game.arsenal.spin.toFixed(2) }));
      out[id] = { ...r, shots: (await page.evaluate(() => window.__game.arsenal.shots)) - s0 };
      await aimUp(page);
    }
    res.guns2 = { ...out, errors: errs };
    await page.close();
  }
  if (want('sticky')) {
    const { page, errs } = await fresh();
    await page.keyboard.press('Digit5'); await sleep(200); await page.keyboard.press('Digit5'); await sleep(300);
    const sel = await page.evaluate(() => window.__game.arsenal.current);
    // a car 7 m ahead, standing still
    await page.evaluate(() => {
      const g = window.__game, pl = g.player, c = Math.cos(g.camYaw), s = Math.sin(g.camYaw);
      const o = g.traffic.vehicles.find((v) => !v.dead && v.type !== 'heli' && v.type !== 'police' && v.type !== 'bike' && Math.hypot(v.x - pl.x, v.z - pl.z) > 12);
      o.ai = null; o.setDriver(null); o.vx = o.vz = 0; o.speed = 0; o.x = pl.x + c * 7; o.z = pl.z + s * 7; o.h = g.camYaw + Math.PI / 2; window.__car = o;
    });
    await aimDown(page);
    await page.evaluate(() => { const g = window.__game; g.camPitch = 0.32; });
    await sleep(400);
    await page.screenshot({ path: `${shotDir}/sticky_arc.png` });
    await page.mouse.down({ button: 'left' }); await sleep(40); await page.mouse.up({ button: 'left' }); await sleep(1600);
    await aimUp(page);
    const st = await page.evaluate(() => ({ placed: window.__game.arsenal.stickyCount, onCar: window.__game.arsenal.stickies?.[0]?.car === window.__car }));
    await page.screenshot({ path: `${shotDir}/sticky_placed.png` });
    // walk away, then K
    await page.evaluate(() => { const g = window.__game, pl = g.player; pl.x -= Math.cos(g.camYaw) * 14; pl.z -= Math.sin(g.camYaw) * 14; });
    await sleep(300);
    await page.keyboard.press('KeyK'); await sleep(700);
    await page.screenshot({ path: `${shotDir}/sticky_boom.png` });
    const after = await page.evaluate(() => ({ wrecked: window.__car.wrecked, left: window.__game.arsenal.stickyCount }));
    res.sticky = { selected: sel, ...st, ...after, errors: errs };
    await page.close();
  }
  if (want('speed')) {
    const { page, errs } = await fresh();
    const sp = {};
    for (const [mods, name] of [[[], 'jog'], [['ShiftLeft'], 'sprint'], [['AltLeft'], 'walk']]) {
      for (const m of mods) await page.keyboard.down(m);
      await page.keyboard.down('KeyW'); await sleep(2200);
      sp[name] = await page.evaluate(() => +(window.__game.player.speed * 3.6).toFixed(1));
      await page.keyboard.up('KeyW'); for (const m of mods) await page.keyboard.up(m); await sleep(800);
    }
    res.speedKmh = { ...sp, errors: errs };
    await page.close();
  }
} finally { console.log(JSON.stringify(res, null, 1)); await browser.close(); server.close(); }
