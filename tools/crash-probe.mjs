// Solid-collision and crash-damage test on the real GPU (hidden Chrome): ram a parked car at 100 km/h, a pole / tree
// and a building at 200 km/h, side-swipe a car; report how deep the bodies overlap and whether anything went through.
// Then the crash stages (smoke / thick smoke / fire / blast by hit count).
// Usage: node tools/crash-probe.mjs <outDir> [shotDir]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir] = process.argv.slice(2);
if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4330);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4330/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.$eval('#play', (b) => b.click()); await sleep(3500);
  await page.evaluate(() => {
    const g = window.__game; g.introT = -1;
    const cars = g.traffic.vehicles.filter((v) => v.type !== 'heli' && v.type !== 'bike' && !v.dead && v.realModel);
    const pl = g.player; cars.sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z));
    window.__A = cars[0]; window.__B = cars[1];
    for (const o of [...g.traffic.vehicles]) if (o !== cars[0] && o !== cars[1] && o.type !== 'heli') g.traffic.remove(o);
    g.traffic.vehicles = g.traffic.vehicles.filter((o) => !o.dead); g.traffic.target = 0;
    g.police.addStar = () => {}; g.crime = () => {};
    for (const p of g.peds) { p.x += 5000; }
    g.enterVehicle(cars[0]);
    // overlap depth of two boxes (separating axes)
    window.__sat = (a, b) => {
      const A = { x: a.x, z: a.z, fx: Math.cos(a.h), fz: Math.sin(a.h), hl: a.halfL, hw: a.halfW }, B = { x: b.x, z: b.z, fx: Math.cos(b.h), fz: Math.sin(b.h), hl: b.halfL, hw: b.halfW };
      const ext = (o, x, z) => o.hl * Math.abs(o.fx * x + o.fz * z) + o.hw * Math.abs(-o.fz * x + o.fx * z);
      let best = Infinity; for (const [x, z] of [[A.fx, A.fz], [-A.fz, A.fx], [B.fx, B.fz], [-B.fz, B.fx]]) { const o = ext(A, x, z) + ext(B, x, z) - Math.abs((B.x - A.x) * x + (B.z - A.z) * z); if (o <= 0) return 0; best = Math.min(best, o); }
      return best;
    };
    // a clear flat spot to run the tests: the player's spot
    window.__run = (setup, ms, sample) => new Promise((res) => {
      setup(); let worst = 0; const t0 = performance.now();
      const f = () => { worst = Math.max(worst, sample()); if (performance.now() - t0 < ms) requestAnimationFrame(f); else res(worst); };
      requestAnimationFrame(f);
    });
  });
  // A: 100 km/h head-on into a parked car
  await page.keyboard.down('KeyW');
  out.headOn = await page.evaluate(async () => {
    const g = window.__game, A = window.__A, B = window.__B;
    const sx = A.x, sz = A.z, h = A.h, fx = Math.cos(h), fz = Math.sin(h);
    const worst = await window.__run(() => {
      B.ai = null; B.x = sx + fx * 30; B.z = sz + fz * 30; B.h = h + 0.3; B.vx = B.vz = B.w = 0; B.speed = 0;
      A.x = sx; A.z = sz; A.h = h; A.vx = fx * 28; A.vz = fz * 28; A.speed = 28; A.w = 0; A.crashes = 0;
    }, 2500, () => window.__sat(A, B));
    const passed = ((A.x - B.x) * fx + (A.z - B.z) * fz) > 0;
    return { maxOverlapM: +worst.toFixed(3), passedThrough: passed, crashesCounted: A.crashes, otherCrashes: B.crashes, stageA: A.crashStage, kmhAfter: Math.round(Math.hypot(A.vx, A.vz) * 3.6), bMovedM: +Math.hypot(B.x - (sx + fx * 30), B.z - (sz + fz * 30)).toFixed(1), aSpin: +A.w.toFixed(2) };
  });
  if (shotDir) await page.screenshot({ path: `${shotDir}/c1_headon.png` });
  // B: side-swipe, passing 0.3 m too close at 60 km/h
  out.sideSwipe = await page.evaluate(async () => {
    const A = window.__A, B = window.__B; const sx = A.x, sz = A.z, h = A.h, fx = Math.cos(h), fz = Math.sin(h), lx = -fz, lz = fx;
    const off = A.halfW + B.halfW - 0.3;
    const worst = await window.__run(() => {
      B.ai = null; B.x = sx + fx * 25 + lx * off; B.z = sz + fz * 25 + lz * off; B.h = h; B.vx = B.vz = B.w = 0;
      A.x = sx; A.z = sz; A.h = h; A.vx = fx * 17; A.vz = fz * 17; A.speed = 17; A.w = 0;
    }, 2200, () => window.__sat(A, B));
    return { maxOverlapM: +worst.toFixed(3), kmhAfter: Math.round(Math.hypot(A.vx, A.vz) * 3.6), headingChangeDeg: Math.round((A.h - h) * 57.3) };
  });
  // C: 200 km/h into a pole / tree (round solid) and a building
  for (const kind of ['circle', 'poly']) {
    out[kind === 'circle' ? 'poleTree200' : 'building200'] = await page.evaluate(async (kind) => {
      const g = window.__game, A = window.__A, W = g.world;
      const list = W.solids.query(A.x, A.z, 400, []).filter((s) => s.kind === kind && (kind === 'circle' ? s.r < 0.6 : (s.maxx - s.minx) > 8 && (s.maxx - s.minx) < 60 && (s.maxz - s.minz) < 60));
      // one with open ground in front of it (nothing else solid in the 40 m run-up)
      for (const s of list.sort((a, b) => Math.hypot((a.x ?? (a.minx + a.maxx) / 2) - A.x, (a.z ?? (a.minz + a.maxz) / 2) - A.z) - Math.hypot((b.x ?? (b.minx + b.maxx) / 2) - A.x, (b.z ?? (b.minz + b.maxz) / 2) - A.z))) {
        const cx = s.x ?? (s.minx + s.maxx) / 2, cz = s.z ?? (s.minz + s.maxz) / 2, reach = kind === 'circle' ? 0 : Math.max(s.maxx - s.minx, s.maxz - s.minz) / 2;
        for (let a = 0; a < 6.28; a += 0.4) {
          const fx = Math.cos(a), fz = Math.sin(a), d0 = reach + 40;
          let clear = true;
          for (let t = reach + 6; t <= d0; t += 1.5) if (W.boxContacts(cx - fx * t, cz - fz * t, fx, fz, A.halfL, A.halfW, 0).length || W.heightAt(cx - fx * t, cz - fz * t, 0) > 0.3) { clear = false; break; }
          if (!clear) continue;
          const sx = cx - fx * d0, sz = cz - fz * d0;
          let maxPen = 0;
          const worst = await window.__run(() => { A.x = sx; A.z = sz; A.y = 0; A.h = a; A.vx = fx * 55; A.vz = fz * 55; A.speed = 55; A.w = 0; A.crashes = 0; },
            2500, () => { for (const c of W.boxContacts(A.x, A.z, Math.cos(A.h), Math.sin(A.h), A.halfL, A.halfW, A.y)) maxPen = Math.max(maxPen, c.pen); return maxPen; });
          const past = ((A.x - cx) * fx + (A.z - cz) * fz);
          return { target: kind === 'circle' ? 'r ' + s.r : 'building ' + Math.round(s.maxx - s.minx) + 'x' + Math.round(s.maxz - s.minz), maxPenM: +worst.toFixed(3), wentThrough: kind === 'circle' ? past > 0 && Math.abs(-(A.x - cx) * fz + (A.z - cz) * fx) < 0.6 : past > reach, kmhAfter: Math.round(Math.hypot(A.vx, A.vz) * 3.6), crashes: A.crashes, stage: A.crashStage };
        }
      }
      return 'no clear target found';
    }, kind);
    if (shotDir) await page.screenshot({ path: `${shotDir}/c_${kind}.png` });
  }
  await page.keyboard.up('KeyW');
  // D: the stages, hit by hit
  out.stages = await page.evaluate(() => {
    const B = window.__B, seq = []; B.crashes = 0; let t = 1000, blew = -1;
    for (let i = 1; i <= 22; i++) { t += 1; const boom = B.registerCrash(8, t); if (boom && blew < 0) { blew = i; window.__game.arsenal.blowUp(B); } seq.push(B.crashStage); }
    const small = []; B.crashes = 0; for (let i = 0; i < 5; i++) small.push(B.registerCrash(2.5, 2000 + i)); // slow bumps
    return { stageAfterEachHit: seq.join(''), blewUpOnHit: blew, wrecked: B.wrecked, slowBumpsCounted: B.crashes };
  });
  await sleep(800);
  if (shotDir) await page.screenshot({ path: `${shotDir}/c_blast.png` });
  out.errors = errs.slice(0, 6);
  console.log(JSON.stringify(out, null, 1));
} finally { await browser.close(); server.close(); }
