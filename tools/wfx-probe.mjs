// Weapon wheel + firing effects check (hidden Chrome, real GPU). Weapon wheel (each group, switching inside a
// group, mouse / scroll / Q / touch / number key), then every gun: the frame of the muzzle flash, the impact on a
// wall, the ground and a car a moment later, reload, and frame times + object counts during a long burst.
// Usage: node tools/wfx-probe.mjs <outDir> <shotDir> [filter: wheel,touch,fire,perf]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'wfxshots', filter = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.ktx2': 'application/octet-stream' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4371);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 900000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const want = (k) => !filter || filter.split(',').includes(k);
const res = {};
const fresh = async (mobile = false) => {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  if (mobile) await page.emulate({ viewport: { width: 844, height: 390, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' });
  else await page.setViewport({ width: 1280, height: 720 });
  // every page starts with no saved game (else New Game asks "start over?" and the game never starts)
  await page.evaluateOnNewDocument(() => { try { localStorage.clear(); } catch {} });
  await page.goto('http://localhost:4371/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await page.$eval('#play', (b) => b.click());
  // a phone: the first touch anywhere switches the game to touch controls
  if (mobile) { await sleep(4000); await page.touchscreen.tap(20, 300); await sleep(500); }
  await sleep(5000);
  return { page, errs };
};
const wheelState = (page) => page.evaluate(() => { const g = window.__game, w = document.querySelector('#wwheel'); return { on: g.wheelOn, cat: w.querySelector('.cat')?.textContent, nm: w.querySelector('.nm')?.textContent, target: g.arsenal.target, cls: w.className }; });
try {
  if (want('wheel')) {
    const { page, errs } = await fresh();
    const out = [];
    // hold Tab, point at each group in turn (mouse flick = wheelX / wheelY), picture each
    await page.keyboard.down('Tab'); await sleep(350);
    for (let c = 0; c < 8; c++) {
      await page.evaluate((c) => { const g = window.__game, a = (c / 8) * Math.PI * 2 - Math.PI / 2; g.input.wheelX = Math.cos(a) * 100; g.input.wheelY = Math.sin(a) * 100; }, c);
      await sleep(260);
      const st = await wheelState(page); out.push(`${c}:${st.cat}/${st.nm}`);
      await page.screenshot({ path: `${shotDir}/wheel_${c}.png` });
    }
    // rifles group: scroll switches AK -> M416 inside it; let go takes it
    await page.evaluate(() => { const g = window.__game, a = (2 / 8) * Math.PI * 2 - Math.PI / 2; g.input.wheelX = Math.cos(a) * 100; g.input.wheelY = Math.sin(a) * 100; });
    await sleep(200); const s1 = await wheelState(page);
    await page.mouse.wheel({ deltaY: 100 }); await sleep(250); const s2 = await wheelState(page);
    await page.screenshot({ path: `${shotDir}/wheel_rifles_m416.png` });
    await page.keyboard.up('Tab'); await sleep(450);
    const held = await wheelState(page);
    // quick tap T stays open; Q switches inside the heavy group; click takes it and does not fire
    await page.keyboard.press('KeyT'); await sleep(350);
    await page.evaluate(() => { const g = window.__game, a = (5 / 8) * Math.PI * 2 - Math.PI / 2; g.input.wheelX = Math.cos(a) * 100; g.input.wheelY = Math.sin(a) * 100; });
    await sleep(200); const h1 = await wheelState(page);
    await page.keyboard.press('KeyQ'); await sleep(200); const h2 = await wheelState(page);
    const shots0 = await page.evaluate(() => window.__game.arsenal.shots);
    await page.mouse.down(); await sleep(200); await page.mouse.up(); await sleep(450);
    const clicked = await wheelState(page);
    const fired = (await page.evaluate(() => window.__game.arsenal.shots)) - shots0;
    // the hand: the gun drawn is the one picked (one model shown)
    await sleep(900);
    const models = await page.evaluate(() => { const g = window.__game; return g.arsenal.gun.children.filter((m) => m.visible).length; });
    // a number key while open: that weapon, wheel shut; time slowed while open
    await page.keyboard.press('KeyT'); await sleep(300);
    const slow = await page.evaluate(async () => { const g = window.__game, t0 = g.t, w0 = performance.now(); await new Promise((r) => setTimeout(r, 500)); return ((g.t - t0) / ((performance.now() - w0) / 1000)).toFixed(2); });
    await page.keyboard.press('Digit1'); await sleep(400);
    const num = await wheelState(page);
    res.wheel = { groups: out.join(' '), scroll: `${s1.nm} -> ${s2.nm}`, held: held.target, closed: !held.on, heavyQ: `${h1.nm} -> ${h2.nm}`, clicked: clicked.target, firedByClick: fired, modelsShown: models, timeRateOpen: slow, numKey: `${num.target} open=${num.on}`, errors: errs };
    await page.close();
  }
  if (want('touch')) {
    const { page, errs } = await fresh(true);
    await page.tap('[data-k="wpn"]'); await sleep(450);
    const open = (await wheelState(page)).on;
    await page.screenshot({ path: `${shotDir}/touch_wheel.png` });
    const at = (i) => page.evaluate((i) => { const r = document.querySelector(`#wwheel .slot[data-i="${i}"]`).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, i);
    // heavy group (two weapons): first tap shows it, arrow switches, second tap takes it
    let b = await at(5); await page.touchscreen.tap(b.x, b.y); await sleep(300);
    const t1 = await wheelState(page);
    const arrow = await page.evaluate(() => { const r = document.querySelector('#wwheel .cy[data-cy="1"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    await page.touchscreen.tap(arrow.x, arrow.y); await sleep(300);
    const t2 = await wheelState(page);
    await page.screenshot({ path: `${shotDir}/touch_heavy.png` });
    b = await at(5); await page.touchscreen.tap(b.x, b.y); await sleep(400);
    const t3 = await wheelState(page);
    // single-weapon group: one tap takes it
    await page.tap('[data-k="wpn"]'); await sleep(450);
    b = await at(1); await page.touchscreen.tap(b.x, b.y); await sleep(400);
    const t4 = await wheelState(page);
    res.touch = { open, firstTap: `${t1.cat}/${t1.nm} open=${t1.on}`, arrow: t2.nm, secondTap: `${t3.target} open=${t3.on}`, smg: `${t4.target} open=${t4.on}`, errors: errs };
    await page.close();
  }
  if (want('fire') || want('perf') || want('close')) {
    const { page, errs } = await fresh();
    // grab the canvas in the same frame the shot is drawn (the flash only lives 2-3 frames)
    await page.evaluate(() => {
      window.__grabShot = () => new Promise((resolve) => {
        const g = window.__game, s0 = g.arsenal.shots; let n = 0;
        const tick = () => {
          if (g.arsenal.shots > s0) { resolve(g.renderer.domElement.toDataURL('image/jpeg', 0.9)); return; }
          if (++n > 240) { resolve(null); return; }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      // a building wall 7-20 m away (direction + what it is made of); a tree / post will do if there is none
      window.__findWall = (any) => {
        const g = window.__game, pl = g.player, V = window.__THREE.Vector3;
        for (let k = 0; k < 72; k++) {
          const a = (k / 72) * Math.PI * 2, o = new V(pl.x, pl.y + 1.5, pl.z), d = new V(Math.cos(a), 0, Math.sin(a));
          const h = g.arsenal.trace(o, d, 30, false);
          if (h.mat && (any ? h.mat !== 'soil' && h.mat !== 'asphalt' : h.mat === 'concrete') && h.dist > 7 && h.dist < 20) return { a, dist: h.dist, mat: h.mat };
        }
        return null;
      };
      // a test run: nobody fights back, no police, you cannot be hurt (the effects are what is checked)
      const g = window.__game; g.hurtPlayer = () => {}; g.onShot = () => {};
    });
    const save = (dataUrl, file) => { if (dataUrl) fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64')); };
    // stand somewhere with a wall in reach: try the start, then walk the player along a few spots
    let wall = await page.evaluate(() => window.__findWall(false));
    for (let i = 0; i < 40 && !wall; i++) {
      await page.evaluate((i) => { const g = window.__game, pl = g.player; pl.x += Math.cos(i) * 25; pl.z += Math.sin(i * 1.7) * 25; }, i);
      await sleep(150); wall = await page.evaluate((i) => window.__findWall(i > 30), i);
    }
    const keys = [['Digit1', 'pistol'], ['Digit6', 'uzi'], ['Digit7', 'shotgun'], ['Digit2', 'ak'], ['Digit8', 'm416'], ['Digit3', 'sniper'], ['Digit9', 'minigun'], ['Digit4', 'rpg']];
    const rows = [];
    if (want('fire')) for (const [k, id] of keys) {
      await page.keyboard.press(k); await sleep(1100);
      await page.evaluate((w, id) => { const g = window.__game; g.arsenal.ammo[id] = 999; if (w) { g.player.h = w.a; g.camYaw = w.a; } g.camPitch = 0.04; }, wall, id);
      await page.mouse.move(640, 360); await page.mouse.down({ button: 'right' }); await sleep(800);
      await page.evaluate(() => { window.__grabP = window.__grabShot(); });
      await page.mouse.down({ button: 'left' });
      const img = await page.evaluate(() => window.__grabP);
      await sleep(id === 'minigun' ? 900 : id === 'uzi' || id === 'ak' || id === 'm416' ? 350 : 60);
      await page.mouse.up({ button: 'left' });
      save(img, `${shotDir}/flash_${id}.jpg`);
      await sleep(140); await page.screenshot({ path: `${shotDir}/impact_${id}_wall.jpg`, type: 'jpeg', quality: 85 });
      // the ground a few metres ahead
      await page.evaluate(() => { window.__game.camPitch = 0.42; }); await sleep(300);
      await page.mouse.down({ button: 'left' }); await sleep(id === 'minigun' ? 700 : 80); await page.mouse.up({ button: 'left' });
      await sleep(150); await page.screenshot({ path: `${shotDir}/impact_${id}_ground.jpg`, type: 'jpeg', quality: 85 });
      await page.mouse.up({ button: 'right' });
      // reload: magazine out, in, full again
      const rl = await page.evaluate(async (id) => {
        const g = window.__game, a = g.arsenal; if (id === 'rpg') return 'single';
        a.ammo[id] = 1; a.reload(); const t0 = a.reloadT;
        await new Promise((r) => setTimeout(r, 400 + t0 * 1000 * 1.6));
        return `${t0.toFixed(2)}s -> ${a.ammo[id]}/${window.__game.arsenal.def?.mag}`;
      }, id);
      const st = await page.evaluate(() => { const g = window.__game; return { kick: g.arsenal.rc.up.toFixed(3), heat: g.arsenal.heat.toFixed(2) }; });
      rows.push(`${id}: reload ${rl} heat ${st.heat}`);
      await sleep(1200);
      await page.screenshot({ path: `${shotDir}/smoke_${id}.jpg`, type: 'jpeg', quality: 85 });
    }
    // close up, frame by frame: the flash, the hit 0.12 s later, the dust 0.7 s later; on a wall (concrete), a tree
    // (wood), the road (asphalt), grass (soil). Canvas frames grabbed at those moments after the shot.
    if (want('close')) {
      await page.evaluate(() => {
        window.__grabSeq = (times) => new Promise((resolve) => {
          const g = window.__game, s0 = g.arsenal.shots, out = []; let t0 = 0, n = 0;
          const tick = (now) => {
            if (!t0) { if (g.arsenal.shots > s0) { t0 = now; out.push(g.renderer.domElement.toDataURL('image/jpeg', 0.9)); } }
            else if (out.length < times.length + 1 && now - t0 >= times[out.length - 1]) out.push(g.renderer.domElement.toDataURL('image/jpeg', 0.9));
            if (out.length >= times.length + 1 || ++n > 400) { resolve(out); return; }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        window.__find = (mat, lo, hi, pitch) => {
          const g = window.__game, pl = g.player, V = window.__THREE.Vector3;
          for (let k = 0; k < 72; k++) {
            const a = (k / 72) * Math.PI * 2, o = new V(pl.x, pl.y + 1.6, pl.z), d = new V(Math.cos(a) * Math.cos(pitch), -Math.sin(pitch), Math.sin(a) * Math.cos(pitch));
            const h = g.arsenal.trace(o, d, 40, false);
            if (h.mat === mat && h.dist > lo && h.dist < hi) return a;
          }
          return null;
        };
      });
      const targets = [['concrete', 0, 4, 14], ['wood', 0, 4, 14], ['asphalt', 0.32, 2, 9], ['soil', 0.32, 2, 9]];
      const guns = [['Digit1', 'pistol'], ['Digit7', 'shotgun'], ['Digit2', 'ak'], ['Digit3', 'sniper']];
      for (const [mat, pitch, lo, hi] of targets) {
        let a = null;
        for (let i = 0; i < 60 && a === null; i++) {
          a = await page.evaluate((m, p, lo, hi) => window.__find(m, lo, hi, p), mat, pitch, lo, hi);
          if (a === null) { await page.evaluate((i) => { const g = window.__game, pl = g.player; pl.x += Math.cos(i * 2.3) * 14; pl.z += Math.sin(i * 1.3) * 14; }, i); await sleep(120); }
        }
        if (a === null) { rows.push(`close ${mat}: none found`); continue; }
        for (const [k, id] of (mat === 'concrete' ? guns : [guns[2]])) {
          await page.keyboard.press(k); await sleep(1100);
          await page.evaluate((a, p, id) => { const g = window.__game; g.arsenal.ammo[id] = 99; g.player.h = a; g.camYaw = a; g.camPitch = p * 0.75; }, a, pitch, id);
          await page.mouse.down({ button: 'right' }); await sleep(900);
          await page.evaluate((p) => { window.__game.camPitch = p * 0.75; }, pitch);
          await page.evaluate(() => { window.__seqP = window.__grabSeq([120, 700]); });
          await page.mouse.down({ button: 'left' }); await sleep(40); await page.mouse.up({ button: 'left' });
          const imgs = await page.evaluate(() => window.__seqP);
          rows.push(`close ${mat} ${id}: ` + await page.evaluate(() => { const g = window.__game, h = g.arsenal.trace(g.camRay.origin, g.camRay.direction, 300, true); return `${h.mat ?? (h.ped ? 'ped' : h.veh ? 'car' : '?')} @${(h.dist + 2.2).toFixed(1)}m`; }));
          imgs.forEach((im, j) => save(im, `${shotDir}/close_${mat}_${id}_${j}.jpg`));
          await page.mouse.up({ button: 'right' }); await sleep(600);
        }
      }
    }
    // a car: sparks off the metal, glass
    if (want('fire')) {
      const car = await page.evaluate(() => {
        const g = window.__game, pl = g.player;
        const v = g.traffic.vehicles.filter((v) => !v.dead && v.type === 'car').sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
        if (!v) return null;
        v.ai = null; v.driver = null; v.vx = v.vz = 0;
        pl.x = v.x - Math.cos(v.h + 1.57) * 8; pl.z = v.z - Math.sin(v.h + 1.57) * 8;
        const a = Math.atan2(v.z - pl.z, v.x - pl.x); pl.h = a; g.camYaw = a; g.camPitch = 0.1;
        return v.type;
      });
      await page.keyboard.press('Digit2'); await sleep(1200);
      await page.mouse.down({ button: 'right' }); await sleep(700);
      await page.evaluate(() => { window.__grabP = window.__grabShot(); });
      await page.mouse.down({ button: 'left' }); const img = await page.evaluate(() => window.__grabP); await sleep(250); await page.mouse.up({ button: 'left' });
      save(img, `${shotDir}/flash_car.jpg`);
      await sleep(60); await page.screenshot({ path: `${shotDir}/impact_car.jpg`, type: 'jpeg', quality: 85 });
      await page.mouse.up({ button: 'right' });
      rows.push(`car: ${car}`);
    }
    // performance: 6 s of minigun at full rate vs standing still; object / memory counts must come back down
    if (want('perf')) {
      await page.keyboard.press('Digit9'); await sleep(1500);
      await page.evaluate(() => { const g = window.__game; g.arsenal.ammo.minigun = 9999; g.camPitch = 0.2; });
      const count = () => page.evaluate(() => { const g = window.__game; let n = 0; g.scene.traverse(() => n++); const m = g.renderer.info.memory; return { objs: n, geo: m.geometries, tex: m.textures, prog: g.renderer.info.programs?.length ?? 0 }; });
      const frames = (ms) => page.evaluate((ms) => new Promise((r) => { const d = []; let last = performance.now(); const t0 = last; const f = (now) => { d.push(now - last); last = now; if (now - t0 < ms) requestAnimationFrame(f); else { d.sort((a, b) => a - b); r({ avg: (d.reduce((a, b) => a + b, 0) / d.length).toFixed(1), p95: d[Math.floor(d.length * 0.95)].toFixed(1), max: d[d.length - 1].toFixed(1), n: d.length }); } }; requestAnimationFrame(f); }), ms);
      const c0 = await count();
      const idle = await frames(3000);
      await page.mouse.down({ button: 'right' }); await sleep(600); await page.mouse.down({ button: 'left' });
      const firing = await frames(6000);
      const c1 = await count();
      await page.mouse.up({ button: 'left' }); await page.mouse.up({ button: 'right' });
      await sleep(9000);
      const c2 = await count();
      const voices = await page.evaluate(() => window.__game.sound.voices);
      res.perf = { idle, firing, before: c0, during: c1, after: c2, soundVoicesAfter: voices };
    }
    res.fire = { wall, rows, errors: errs };
    await page.close();
  }
} catch (e) { res.crash = String(e.stack || e); }
console.log(JSON.stringify(res, null, 1));
await browser.close(); server.close();
