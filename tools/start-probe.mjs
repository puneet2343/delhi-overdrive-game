// First-minute probe on the real GPU (hidden Chrome), real keys like a new player:
// 1) press W for 1.5 s from the spawn (blocked by a fence?), 2) E next to the nearest car (how long until driving?),
// 3) W for 4 s (crash at once? stuck?), 4) drive a loop with A/D for 20 s and count wall pins / crash damage.
// Usage: node tools/start-probe.mjs <outDir> <shotDir> [runs]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'startshots', runsArg = '1'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4337);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  for (let run = 0; run < +runsArg; run++) {
    const page = await browser.newPage(); const errs = [];
    page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.setViewport({ width: 1280, height: 720 });
    await page.goto('http://localhost:4337/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
    await page.click('#play'); await sleep(5200);   // the intro swoop ends
    const st = () => page.evaluate(() => {
      const g = window.__game, pl = g.player, v = pl.vehicle;
      return { x: +pl.x.toFixed(1), z: +pl.z.toFixed(1), h: +pl.h.toFixed(2), camYaw: +g.camYaw.toFixed(2), inCar: v ? v.model || v.type : null, kmh: Math.round((v ? Math.hypot(v.vx, v.vz) : pl.speed) * 3.6),
        crashes: v ? v.crashes : null, boarding: !!g.boarding, hp: v ? Math.round(v.hp) : null };
    });
    const out = { run };
    const s0 = await st(); out.spawn = s0;
    await page.screenshot({ path: `${shotDir}/r${run}_0_spawn.png` });
    // 1. walk forward
    await page.keyboard.down('KeyW'); await sleep(1500); await page.keyboard.up('KeyW'); await sleep(400);
    const s1 = await st(); out.walk1_5s = { moved: +Math.hypot(s1.x - s0.x, s1.z - s0.z).toFixed(1) };
    await page.screenshot({ path: `${shotDir}/r${run}_1_walked.png` });
    // 2. walk back to spawn spot and press E (nearest car)
    await page.evaluate(() => { const g = window.__game; g.player.x = g.start0.x; g.player.z = g.start0.z; g.pvx = g.pvz = 0; });
    await sleep(300);
    const near = await page.evaluate(() => { const g = window.__game, pl = g.player; const vs = g.traffic.vehicles.filter((v) => !v.dead && v.type !== 'heli').map((v) => ({ m: v.model || v.type, d: +Math.hypot(v.x - pl.x, v.z - pl.z).toFixed(1) })).sort((a, b) => a.d - b.d); return vs.slice(0, 4); });
    out.nearestCars = near;
    const tE = Date.now(); await page.keyboard.press('KeyE');
    let entered = null;
    for (let i = 0; i < 40; i++) { await sleep(250); const s = await st(); if (s.inCar && !s.boarding) { entered = s; break; } }
    out.enter = { car: entered?.inCar ?? null, secsToDrive: entered ? +((Date.now() - tE) / 1000).toFixed(1) : null };
    await page.screenshot({ path: `${shotDir}/r${run}_2_incar.png` });
    // what is in front of / behind the car
    out.around = await page.evaluate(() => {
      const g = window.__game, v = g.player.vehicle; if (!v) return null;
      const fx = Math.cos(v.h), fz = Math.sin(v.h), res = { ahead: null, behind: null };
      for (const o of g.traffic.vehicles) { if (o === v || o.dead) continue; const dx = o.x - v.x, dz = o.z - v.z, al = dx * fx + dz * fz, lat = -dx * fz + dz * fx; if (Math.abs(lat) > 2.2) continue; const gap = Math.abs(al) - v.halfL - o.halfL; if (al > 0 && (res.ahead === null || gap < res.ahead.gap)) res.ahead = { m: o.model || o.type, gap: +gap.toFixed(1) }; if (al < 0 && (res.behind === null || gap < res.behind.gap)) res.behind = { m: o.model || o.type, gap: +gap.toFixed(1) }; }
      let wall = null; for (let t = 0; t < 30; t += 0.5) { if (g.world.solidAt(v.x + fx * (v.halfL + t), v.z + fz * (v.halfL + t), 1)) { wall = t; break; } } res.wallAheadM = wall;
      return res;
    });
    // 3. drive off
    await page.evaluate(() => { window.__imp = 0; const g = window.__game, v = g.player.vehicle; if (v) { v.__hp0 = v.hp; } });
    await page.keyboard.down('KeyW'); await sleep(4000);
    const s3 = await st(); await page.screenshot({ path: `${shotDir}/r${run}_3_drove.png` });
    await page.keyboard.up('KeyW');
    out.driveOff = { kmhAfter4s: s3.kmh, moved: +Math.hypot(s3.x - s0.x, s3.z - s0.z).toFixed(1), hpLost: await page.evaluate(() => { const v = window.__game.player.vehicle; return v ? Math.round(v.__hp0 - v.hp) : null; }) };
    // 4. 20 s of driving with a weave: count pins (pressing W but < 4 km/h for > 0.7 s)
    let pins = 0, slowT = 0, maxK = 0;
    const keys = ['KeyA', 'KeyD'];
    await page.keyboard.down('KeyW');
    for (let i = 0; i < 80; i++) {
      if (i % 12 === 0) { await page.keyboard.up(keys[(i / 12 + 1) % 2]); await page.keyboard.down(keys[(i / 12) % 2]); }
      if (i % 12 === 5) { await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD'); }
      await sleep(250);
      const s = await st(); maxK = Math.max(maxK, s.kmh);
      if (s.kmh < 4) { slowT += 0.25; if (slowT >= 0.75 && slowT < 1) { pins++; await page.keyboard.up('KeyW'); await page.keyboard.down('KeyS'); await sleep(900); await page.keyboard.up('KeyS'); await page.keyboard.down('KeyW'); } } else slowT = 0;
    }
    await page.keyboard.up('KeyW'); await page.keyboard.up('KeyA'); await page.keyboard.up('KeyD');
    out.weave20s = { pins, maxKmh: maxK, crashes: await page.evaluate(() => window.__game.player.vehicle?.crashes ?? null) };
    await page.screenshot({ path: `${shotDir}/r${run}_4_end.png` });
    out.errors = errs.slice(0, 5);
    console.log(JSON.stringify(out));
    await page.close();
  }
} finally { await browser.close(); server.close(); }
