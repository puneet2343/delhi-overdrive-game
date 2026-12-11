// Vehicle / NPC physics stress probe (hidden browser, no window).
//  CC. car-to-car crashes in isolation (rear-end, head-on, T-bone, glancing, bumps, bus, bike, auto)
//  WL. cars driven square into building walls at 30..200 km/h (tunnelling, stuck inside, bounce, spin)
//  RD. a long random drive through the real city with traffic (game.step + keys): spurious hops, teleports,
//      spin spikes, wall / car overlap, body vs ground
//  RT. ram real traffic; RG. ragdolls (car hits, kerb, blast, run over, get-up); GU. get-up frames (shots)
//  NV. drivers stop for people / bodies, can't-stop hits, nobody inside a car; PU. 12-car pile-up;
//  JP. flyover flat out (crest, landing); SK. soak: minutes of the full game with the player driving
// Usage: node tools/phys-probe.mjs <outDir> [only=CC,WL,RD,...] [seconds for RD]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', onlyArg = '', rdSecsArg = '60', shotDir = ''] = process.argv.slice(2);
const only = onlyArg ? onlyArg.split(',') : null;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(d); });
}).listen(4354);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 1800000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 960, height: 540 });
  await page.goto('http://localhost:4354/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play');
  await new Promise((r) => setTimeout(r, 3000));
  await page.evaluate(() => {
    const g = window.__game; cancelAnimationFrame(g.raf); g.raf = 0; g.step = g.step.bind(g);
    // shared helpers
    window.__P = {
      sat(a, b, grow = 0) {   // overlap depth of two vehicle footprints (0 = apart)
        const A = { x: a.x, z: a.z, fx: Math.cos(a.h), fz: Math.sin(a.h), hl: a.halfL + grow, hw: a.halfW + grow };
        const B = { x: b.x, z: b.z, fx: Math.cos(b.h), fz: Math.sin(b.h), hl: b.halfL + grow, hw: b.halfW + grow };
        const dx = B.x - A.x, dz = B.z - A.z; let best = Infinity;
        const ext = (o, x, z) => o.hl * Math.abs(o.fx * x + o.fz * z) + o.hw * Math.abs(-o.fz * x + o.fx * z);
        for (const [x, z] of [[A.fx, A.fz], [-A.fz, A.fx], [B.fx, B.fz], [-B.fz, B.fx]]) { const o = ext(A, x, z) + ext(B, x, z) - Math.abs(dx * x + dz * z); if (o <= 0) return 0; best = Math.min(best, o); }
        return best;
      },
      wallPen(W, v) { let m = 0; for (const c of W.boxContacts(v.x, v.z, Math.cos(v.h), Math.sin(v.h), v.halfL, v.halfW, v.y, 0, 0)) m = Math.max(m, c.pen); return m; },
    };
  });
  const res = {};
  const want = (k) => !only || only.includes(k);

  // ---------------- CC. car to car in isolation ----------------
  if (want('CC')) res.CC = await page.evaluate(() => {
    const g = window.__game, W = g.world, { Vehicle } = window.__dbg, P = window.__P;
    const save = { bc: W.boxContacts, rc: W.resolveCircle, bw: W.bridgeWall, ha: W.heightAt, sa: W.surfaceAt, tv: g.traffic.vehicles, px: g.player.x, pz: g.player.z, peds: g.peds };
    W.boxContacts = () => []; W.resolveCircle = () => ({ hit: false, nx: 0, nz: 0 }); W.bridgeWall = () => null; W.heightAt = () => 0.08; W.surfaceAt = () => 'road';
    g.peds = [];
    const X0 = g.player.x + 3000, Z0 = g.player.z + 3000, dt = 1 / 60;
    const mk = (type, drv) => { const v = new Vehicle(type); if (drv) v.driver = drv; v.y = 0.08; return v; };
    const run = (name, A, B) => {
      const a = mk(A.type, 'player'), b = mk(B.type, B.drv ?? null);
      for (const [v, s] of [[a, A], [b, B]]) { v.x = X0 + s.x; v.z = Z0 + s.z; v.h = s.h; const sp = s.kmh / 3.6; v.vx = Math.cos(s.h) * sp; v.vz = Math.sin(s.h) * sp; v.speed = sp; }
      if (B.drv === 'player') b.driver = 'player';
      g.traffic.vehicles = [a, b]; g.player.x = a.x; g.player.z = a.z;
      const ax0 = Math.cos(A.h), az0 = Math.sin(A.h), side0 = Math.sign((b.x - a.x) * ax0 + (b.z - a.z) * az0);
      const m = { maxPen: 0, penFramesOver10cm: 0, airA: 0, airB: 0, maxVy: 0, maxWa: 0, maxWb: 0, maxTilt: 0, flipped: false, teleports: 0, nan: false, contactAt: -1, passThrough: false };
      let t = 0, touched = false;
      for (let f = 0; f < 240; f++) {
        const pa = [a.x, a.z], pb = [b.x, b.z];
        const holdA = !touched && A.kmh > 0;
        for (const [v, s, hold] of [[a, A, holdA], [b, B, !touched && B.kmh > 0]]) {
          if (v.driver === 'player') { const sp = Math.hypot(v.vx, v.vz) * 3.6; v.drive(dt, hold && sp < s.kmh ? 0.6 : 0, 0, 0, false, W); }
          else v.drive(dt, 0, 1, 0, false, W, true);
        }
        g.vehicleCollisions();
        const pen = P.sat(a, b);
        if (P.sat(a, b, 0.06) > 0 && !touched) { touched = true; m.contactAt = +t.toFixed(2); }
        m.maxPen = Math.max(m.maxPen, pen); if (pen > 0.1) m.penFramesOver10cm++;
        if (a.airborne) m.airA++; if (b.airborne) m.airB++;
        m.maxVy = Math.max(m.maxVy, Math.abs(a.vy), Math.abs(b.vy));
        m.maxWa = Math.max(m.maxWa, Math.abs(a.w)); m.maxWb = Math.max(m.maxWb, Math.abs(b.w));
        m.maxTilt = Math.max(m.maxTilt, Math.abs(a.roll), Math.abs(a.pitch), Math.abs(b.roll), Math.abs(b.pitch));
        if (a.flipped || b.flipped) m.flipped = true;
        for (const [v, p0] of [[a, pa], [b, pb]]) { const d = Math.hypot(v.x - p0[0], v.z - p0[1]); if (d > Math.hypot(v.vx, v.vz) * dt * 2 + 0.35) m.teleports++; if (!Number.isFinite(v.x + v.z + v.y + v.h)) m.nan = true; }
        t += dt;
      }
      // pass-through: ended up on the other side along the approach line, overlapping sideways (went through it)
      const side1 = Math.sign((b.x - a.x) * ax0 + (b.z - a.z) * az0), lat = Math.abs(-(b.x - a.x) * az0 + (b.z - a.z) * ax0);
      m.passThrough = side0 !== side1 && lat < a.halfW + b.halfW && A.kmh > 0;
      for (const k of ['maxPen', 'maxVy', 'maxWa', 'maxWb', 'maxTilt']) m[k] = +m[k].toFixed(2);
      m.endKmhA = +(Math.hypot(a.vx, a.vz) * 3.6).toFixed(0); m.endKmhB = +(Math.hypot(b.vx, b.vz) * 3.6).toFixed(0);
      return { name, ...m };
    };
    const P2 = Math.PI / 2, out = [];
    out.push(run('bump 10 kmh rear', { type: 'car', x: -5.2, z: 0, h: 0, kmh: 10 }, { type: 'car', x: 0, z: 0, h: 0, kmh: 0 }));
    out.push(run('rear-end 50', { type: 'car', x: -12, z: 0, h: 0, kmh: 50 }, { type: 'car', x: 0, z: 0, h: 0, kmh: 0 }));
    out.push(run('rear-end 100', { type: 'car', x: -20, z: 0, h: 0, kmh: 100 }, { type: 'car', x: 0, z: 0, h: 0, kmh: 0 }));
    out.push(run('head-on 60+60', { type: 'car', x: -14, z: 0, h: 0, kmh: 60 }, { type: 'car', x: 14, z: 0, h: Math.PI, kmh: 60, drv: 'player' }));
    out.push(run('head-on 110+110', { type: 'car', x: -20, z: 0, h: 0, kmh: 110 }, { type: 'car', x: 20, z: 0, h: Math.PI, kmh: 110, drv: 'player' }));
    out.push(run('T-bone 60', { type: 'car', x: -12, z: 0, h: 0, kmh: 60 }, { type: 'car', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('T-bone 130', { type: 'car', x: -20, z: 0, h: 0, kmh: 130 }, { type: 'car', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('T-bone 200', { type: 'sport', x: -25, z: 0, h: 0, kmh: 200 }, { type: 'car', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('glancing 20deg 80', { type: 'car', x: -15, z: -4.2, h: 0.35, kmh: 80 }, { type: 'car', x: 0, z: 0, h: 0, kmh: 0 }));
    out.push(run('side-swipe 40', { type: 'car', x: -10, z: -1.7, h: 0, kmh: 40 }, { type: 'car', x: 0, z: 0, h: 0, kmh: 0 }));
    out.push(run('car 60 into bus', { type: 'car', x: -14, z: 0, h: 0, kmh: 60 }, { type: 'bus', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('bike 50 into car', { type: 'bike', x: -10, z: 0, h: 0, kmh: 50 }, { type: 'car', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('car 40 into auto', { type: 'car', x: -10, z: 0, h: 0, kmh: 40 }, { type: 'auto', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('head-on 200+200', { type: 'sport', x: -30, z: 0.6, h: 0, kmh: 200 }, { type: 'sport', x: 30, z: -0.6, h: Math.PI, kmh: 200, drv: 'player' }));
    out.push(run('car 180 into bike side', { type: 'sport', x: -25, z: 0, h: 0, kmh: 180 }, { type: 'bike', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('bike 150 into car side', { type: 'bike', x: -20, z: 0, h: 0, kmh: 150 }, { type: 'car', x: 0, z: 0, h: P2, kmh: 0 }));
    out.push(run('bus 50 into car', { type: 'bus', x: -16, z: 0, h: 0, kmh: 50 }, { type: 'car', x: 0, z: 0, h: P2, kmh: 0 }));
    Object.assign(W, {}); delete W.boxContacts; delete W.resolveCircle; delete W.bridgeWall; delete W.heightAt; delete W.surfaceAt;
    g.traffic.vehicles = save.tv; g.player.x = save.px; g.player.z = save.pz; g.peds = save.peds;
    return out;
  });

  // ---------------- WL. into building walls ----------------
  if (want('WL')) res.WL = await page.evaluate(() => {
    const g = window.__game, W = g.world, { Vehicle } = window.__dbg, P = window.__P, dt = 1 / 60;
    const px = g.player.x, pz = g.player.z;
    // a long straight wall of a building, with 25 m of clear ground (road) straight out from its middle
    const cands = [];
    for (const cell of W.solids.cells.values()) for (const s of cell) {
      if (s.kind !== 'poly' || s.ramp || (s.top ?? 22) < 3 || Math.hypot((s.minx + s.maxx) / 2 - px, (s.minz + s.maxz) / 2 - pz) > 900) continue;
      for (let i = 0; i < s.pts.length; i++) {
        const A = s.pts[i], B = s.pts[(i + 1) % s.pts.length], L = Math.hypot(B[0] - A[0], B[1] - A[1]);
        if (L < 9) continue;
        const mx = (A[0] + B[0]) / 2, mz = (A[1] + B[1]) / 2;
        let nx = (B[1] - A[1]) / L, nz = -(B[0] - A[0]) / L;
        if (P.pointIn ? 0 : 0) {}
        // outward normal: the side whose probe point is not inside this solid
        const inside = (x, z) => { let c = false; for (let a = 0, b = s.pts.length - 1; a < s.pts.length; b = a++) { const [xi, zi] = s.pts[a], [xj, zj] = s.pts[b]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c; } return c; };
        if (inside(mx + nx * 0.5, mz + nz * 0.5)) { nx = -nx; nz = -nz; }
        let clear = true;
        for (let d = 3; d <= 28 && clear; d += 1.5) for (const o of [-1.2, 0, 1.2]) {
          const x = mx + nx * d - nz * o, z = mz + nz * d + nx * o;
          if (W.boxContacts(x, z, 1, 0, 0.4, 0.4, 0.08).length || Math.abs(W.heightAt(x, z, 0.08) - 0.08) > 0.2) clear = false;
        }
        if (clear) cands.push({ mx, mz, nx, nz, top: s.top ?? 22 });
      }
    }
    const out = { walls: cands.length, runs: [] };
    const sel = cands.slice(0, 3);
    for (const c of sel) for (let kmh of [30, 60, 120, 200, -150]) {
      const v = new Vehicle(kmh === -150 ? 'bike' : kmh >= 200 ? 'sport' : 'car'); v.driver = 'player';
      if (kmh < 0) kmh = -kmh;
      const h = Math.atan2(-c.nz, -c.nx), sp = kmh / 3.6;
      v.x = c.mx + c.nx * 24; v.z = c.mz + c.nz * 24; v.y = W.heightAt(v.x, v.z, 0.08); v.h = h; v.vx = Math.cos(h) * sp; v.vz = Math.sin(h) * sp; v.speed = sp;
      let maxPen = 0, through = false, air = 0, maxW = 0, minD = 99, hitAt = -1, tele = 0, t = 0;
      for (let f = 0; f < 180; f++) {
        const p0 = [v.x, v.z];
        const im = v.drive(dt, Math.hypot(v.vx, v.vz) * 3.6 < kmh && hitAt < 0 ? 0.6 : 0, 0, 0, false, W);
        if (im > 2 && hitAt < 0) hitAt = +t.toFixed(2);
        const d = (v.x - c.mx) * c.nx + (v.z - c.mz) * c.nz;   // distance of the car's centre out from the wall
        minD = Math.min(minD, d); if (d < 0) through = true;
        maxPen = Math.max(maxPen, P.wallPen(W, v)); if (v.airborne) air++; maxW = Math.max(maxW, Math.abs(v.w));
        if (Math.hypot(v.x - p0[0], v.z - p0[1]) > Math.hypot(v.vx, v.vz) * dt * 2 + 0.35) tele++;
        t += dt;
      }
      out.runs.push({ kmh, type: v.type, hitAt, minCentreDist: +minD.toFixed(2), halfL: +v.halfL.toFixed(2), through, maxPen: +maxPen.toFixed(3), airFrames: air, maxYaw: +maxW.toFixed(2), bounceKmh: +(((v.vx * c.nx + v.vz * c.nz)) * 3.6).toFixed(0), teleports: tele });
    }
    return out;
  });

  // ---------------- RT. ram real traffic (AI cars on rails) with the player's car, through game.step ----------------
  if (want('RT')) res.RT = await page.evaluate(async () => {
    const g = window.__game, W = g.world, P = window.__P, dt = 1 / 60, inp = g.input, pl = g.player, { Vehicle } = window.__dbg;
    const out = [];
    for (const kmh of [25, 60, 110]) {
      const ai = g.traffic.vehicles.filter((o) => !o.dead && o.ai && o.driver === 'ai' && !o.keep && o.type !== 'heli' && !o.ai.ref.edge.bridge).sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
      if (!ai) { out.push({ kmh, error: 'no ai car' }); continue; }
      const v = new Vehicle('car'); g.traffic.vehicles.push(v); g.scene.add(v.group);
      const sp = kmh / 3.6, back = Math.max(8, sp * 0.6);
      v.h = ai.h; v.x = ai.x - Math.cos(ai.h) * (back + ai.halfL + 2.4); v.z = ai.z - Math.sin(ai.h) * (back + ai.halfL + 2.4); v.y = W.heightAt(v.x, v.z, 0.08);
      g.enterVehicle(v); v.setDoor('driver', false);
      v.vx = Math.cos(v.h) * (sp + Math.hypot(ai.vx, ai.vz)); v.vz = Math.sin(v.h) * (sp + Math.hypot(ai.vx, ai.vz));
      const m = { kmh, hitAt: -1, airPlayer: 0, airOther: 0, maxYawPlayer: 0, maxYawOther: 0, maxCarPen: 0, carPenOver20: 0, tele: 0, aiFreed: false, flips: 0 };
      for (let f = 0; f < 240; f++) {
        inp.keys.clear(); if (m.hitAt < 0) inp.keys.add('w');
        const p0 = [v.x, v.z], q0 = [ai.x, ai.z];
        g.step(dt); inp.endFrame();
        if (m.hitAt < 0 && P.sat(v, ai, 0.06) > 0) m.hitAt = +(f * dt).toFixed(2);
        if (v.airborne) m.airPlayer++; if (ai.airborne) m.airOther++;
        m.maxYawPlayer = Math.max(m.maxYawPlayer, Math.abs(v.w)); m.maxYawOther = Math.max(m.maxYawOther, Math.abs(ai.w));
        for (const o of g.traffic.vehicles) if (o !== v && !o.dead && Math.abs(o.x - v.x) < 12 && Math.abs(o.z - v.z) < 12 && Math.abs(o.y - v.y) < 2) { const cp = P.sat(v, o); m.maxCarPen = Math.max(m.maxCarPen, cp); if (cp > 0.2) m.carPenOver20++; }
        for (const [o, p] of [[v, p0], [ai, q0]]) if (Math.hypot(o.x - p[0], o.z - p[1]) > Math.hypot(o.vx, o.vz) * dt * 2 + 0.5) m.tele++;
        if (v.flipped || ai.flipped) m.flips++;
      }
      m.aiFreed = !ai.ai;
      for (const k of ['maxYawPlayer', 'maxYawOther', 'maxCarPen']) m[k] = +m[k].toFixed(2);
      out.push(m);
      if (pl.vehicle) { pl.vehicle.setDriver(null); pl.vehicle = null; }
      v.dead = true; g.scene.remove(v.group);
      await new Promise((r) => setTimeout(r, 0));
    }
    return out;
  });

  // ---------------- RG. ragdoll: people knocked down by cars / blasts, run over while lying, getting up ----------------
  if (want('RG')) res.RG = await page.evaluate(async () => {
    const g = window.__game, W = g.world, { Vehicle } = window.__dbg, dt = 1 / 60, pl = g.player;
    const peds = g.peds.filter((p) => p.human.real && !p.cop && !p.task && p.down === 0);
    if (!peds.length) return { error: 'no real peds' };
    // a straight two-way road near the player: lane spot + the kerb edge beside it
    let spot = null;
    for (const rd of W.map.roads) {
      if (!rd.d || rd.b || rd.w < 9 || spot) continue;
      for (let i = 1; i < rd.p.length && !spot; i++) {
        const [ax, az] = rd.p[i - 1], [bx, bz] = rd.p[i], L = Math.hypot(bx - ax, bz - az);
        if (L < 50 || Math.hypot(ax - pl.x, az - pl.z) > 500) continue;
        const ux = (bx - ax) / L, uz = (bz - az) / L, x = ax + ux * L / 2, z = az + uz * L / 2;
        if (Math.abs(W.groundAt(x - uz * (rd.w / 2 + 1.5), z + ux * (rd.w / 2 + 1.5)) - 0.23) < 0.01) spot = { x, z, ux, uz, nx: -uz, nz: ux, w: rd.w };
      }
    }
    if (!spot) return { error: 'no road spot' };
    // bone pairs below the pelvis: their lengths must never change (the pelvis itself moves freely)
    const bonePairs = (p) => { const out = []; let hip = null; p.human.real.root.traverse((o) => { if (o.isBone && !hip && /hip/i.test(o.name)) hip = o; }); hip?.traverse((o) => { if (o.isBone && o !== hip && o.parent?.isBone) out.push([o.parent, o]); }); return out; };
    const T = window.__THREE, A = new T.Vector3(), B = new T.Vector3();
    const lens = (pairs) => pairs.map(([a, b]) => a.getWorldPosition(A).distanceTo(b.getWorldPosition(B)));
    const save = { tv: g.traffic.vehicles };
    const out = [];
    const run = async (name, ped, setup) => {
      g.traffic.vehicles = [];
      ped.task = null; ped.down = 0; ped.killed = false; ped.hp = ped.maxHp; ped.dead = false; ped.fleeT = ped.runT = ped.angryT = 0; ped.clearRag?.();
      const pairs = bonePairs(ped);
      ped.human.group.updateMatrixWorld(true);
      const L0 = lens(pairs);
      const car = setup(ped);
      if (car) { car.px = ped.x; car.pz = ped.z; }
      const m = { name, ragdoll: false, maxStretchPct: 0, sinkFrames: 0, worstSinkCm: 0, insideCarFrames: 0, wallFrames: 0, nan: false, settledAt: -1, gotUpAt: -1, killed: false, endDown: 0, maxJointSpeed: 0 };
      const RAD = ped.rag ? ped.rag.constructor.RAD : null;
      for (let f = 0; f < 60 * 14; f++) {
        if (car) { car.v.x += car.v.vx * dt; car.v.z += car.v.vz * dt; if (car.brakeAt && m.ragdoll && ped.down > car.brakeAt) { car.v.vx *= 0.93; car.v.vz *= 0.93; } }
        if (car && ped.down === 0 && f * dt < 5 && !m.ragdoll) { ped.x = car.px; ped.z = car.pz; ped.curSpd = 0; }   // standing in the road, waiting
        if (car && ped.down === 0 && f * dt < 5) {   // the car meets the person (as game.updatePeds does)
          for (const c of car.v.circles()) if (Math.hypot(ped.x - c.x, ped.z - c.z) < c.r + 0.35 && Math.hypot(car.v.vx, car.v.vz) > 3) { ped.hit(car.v.vx, car.v.vz); break; }
        }
        ped.update(dt, W);
        if (car) { g.traffic.vehicles = [car.v]; g.keepOutOfCars(ped); }
        const rg = ped.rag;
        if (rg) {
          m.ragdoll = true;
          m.maxJointSpeed = Math.max(m.maxJointSpeed, rg.maxSpeed);
          for (let i = 0; i < rg.p.length; i++) {
            const q = rg.p[i]; if (!Number.isFinite(q.x + q.y + q.z)) m.nan = true;
            const gy = W.heightAt(q.x, q.z, q.y), sink = gy - (q.y - (RAD ? RAD[i] : 0));
            if (sink > 0.02) { m.sinkFrames++; m.worstSinkCm = Math.max(m.worstSinkCm, Math.round(sink * 100)); }
          }
          if (car) {
            const v = car.v, c = Math.cos(v.h), sn = Math.sin(v.h);
            const inside = rg.p.some((q, i) => { const dx = q.x - v.x, dz = q.z - v.z, lx = dx * c + dz * sn, lz = -dx * sn + dz * c; return Math.abs(lx) < v.halfL - 0.05 && Math.abs(lz) < v.halfW - 0.05 && q.y < v.y + 1.2; });
            if (inside) m.insideCarFrames++;
          }
          if (W.resolveCircle({ x: rg.hips.x, z: rg.hips.z }, 0.1, rg.hips.y).hit) m.wallFrames++;
          if (rg.asleep && m.settledAt < 0) m.settledAt = +(f * dt).toFixed(2);
        }
        if (m.ragdoll && ped.down === 0 && m.gotUpAt < 0) m.gotUpAt = +(f * dt).toFixed(2);
        if (f % 6 === 0) { ped.human.group.updateMatrixWorld(true); const L = lens(pairs); for (let k = 0; k < L.length; k++) if (L0[k] > 0.02) m.maxStretchPct = Math.max(m.maxStretchPct, Math.abs(L[k] / L0[k] - 1) * 100); }
        if (f % 120 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      m.killed = ped.killed; m.endDown = +ped.down.toFixed(1); m.maxStretchPct = +m.maxStretchPct.toFixed(2); m.maxJointSpeed = +m.maxJointSpeed.toFixed(1);
      out.push(m);
      const fx = ped.rag ? ped.rag.hips.x : ped.x, fz = ped.rag ? ped.rag.hips.z : ped.z, gy = W.heightAt(fx, fz, 0.3);
      (window.__ragShots ??= []).push({ name: 'rag-' + out.length + '-' + name.replace(/[^a-z0-9]+/gi, '-'), ped: g.peds.indexOf(ped), from: [fx + spot.ux * 2.2 + spot.nx * 1.6, gy + 1.5, fz + spot.uz * 2.2 + spot.nz * 1.6], to: [fx, gy + 0.2, fz] });
    };
    const place = (ped, off) => { ped.x = spot.x + spot.nx * off; ped.z = spot.z + spot.nz * off; ped.y = W.heightAt(ped.x, ped.z, 0.3); ped.h = Math.atan2(spot.nz, spot.nx); ped.sync(); };
    const carAt = (kmh, off, back = 14) => { const v = new Vehicle('car'); v.h = Math.atan2(spot.uz, spot.ux); v.x = spot.x - spot.ux * back + spot.nx * off; v.z = spot.z - spot.uz * back + spot.nz * off; v.y = 0.08; const sp = kmh / 3.6; v.vx = spot.ux * sp; v.vz = spot.uz * sp; return { v }; };
    const P = peds.slice(0, 6);
    await run('car 20 kmh', P[0], (p) => { place(p, 1.5); return { ...carAt(20, 1.5), brakeAt: 0.35 }; });
    await run('car 45 kmh', P[1 % P.length], (p) => { place(p, 1.5); return { ...carAt(45, 1.5), brakeAt: 0.3 }; });
    await run('car 80 kmh', P[2 % P.length], (p) => { place(p, 1.5); return { ...carAt(80, 1.5), brakeAt: 0.25 }; });
    await run('car 35 by kerb (lands on footpath)', P[3 % P.length], (p) => { place(p, spot.w / 2 - 0.7); return { ...carAt(35, spot.w / 2 - 1.6), brakeAt: 0.35 }; });
    await run('blast', P[4 % P.length], (p) => { place(p, 1.5); p.damage(500, 0.6, 0.8, 8); return null; });
    await run('run over while lying (15 kmh)', P[5 % P.length], (p) => { place(p, 1.5); p.hit(spot.nx * 4, spot.nz * 4); return { ...carAt(15, 1.5, 22) }; });
    g.traffic.vehicles = save.tv;
    window.__ragPeds = P;
    return { spot: [Math.round(spot.x), Math.round(spot.z)], runs: out };
  });

  if (want('RG') && shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    const n = await page.evaluate((d) => { window.__debugDots = d; return (window.__ragShots ?? []).length; }, !!process.env.DOTS);
    for (let i = 0; i < n; i++) {
      const name = await page.evaluate((i) => {
        const g = window.__game, T = window.__THREE, s = window.__ragShots[i];
        for (const p of window.__ragPeds) p.human.group.visible = g.peds.indexOf(p) === s.ped;
        if (window.__dots) { g.scene.remove(window.__dots); window.__dots = null; }
        const ped = g.peds[s.ped];
        if (ped?.rag && window.__debugDots) {
          const grp = new T.Group(); const geo = new T.SphereGeometry(0.04, 8, 6), mat = new T.MeshBasicMaterial({ color: 0xff0000, depthTest: false });
          for (const q of ped.rag.p) { const m = new T.Mesh(geo, mat); m.position.copy(q); m.renderOrder = 999; grp.add(m); }
          g.scene.add(grp); window.__dots = grp;
          s.dbg = ped.rag.p.map((q) => +(q.y - g.world.heightAt(q.x, q.z, q.y)).toFixed(2));
        }
        const cam = g.camera; cam.position.set(...s.from); cam.lookAt(new T.Vector3(...s.to));
        g.world.update(s.from[0], s.from[2]);
        g.renderer.render(g.scene, cam);
        return s.name + (s.dbg ? ' ' + JSON.stringify(s.dbg) : '');
      }, i);
      console.log('shot', name);
      await (await page.$('canvas')).screenshot({ path: path.join(shotDir, name.split(' ')[0] + '.png') });
    }
    await page.evaluate(() => { for (const p of window.__ragPeds) { p.clearRag?.(); p.down = 0; p.dead = true; p.human.group.visible = true; } });
  }

  // ---------------- GU. getting up after a knock-down: frames for a look (shots only) ----------------
  if (want('GU') && shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    const info = await page.evaluate(() => {
      const g = window.__game, W = g.world, pl = g.player;
      const p = g.peds.filter((q) => q.human.real && !q.cop && !q.task && q.down === 0 && q.human.real.pickup).sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
      if (!p) return null;
      for (const q of g.peds) if (q !== p) q.human.group.visible = false;
      p.task = null; p.hit(Math.cos(p.h) * 5, Math.sin(p.h) * 5); p.killed = false;
      window.__gu = p;
      return { x: p.x, z: p.z };
    });
    if (info) {
      let t = 0, k = 0;
      const marks = [0.25, 0.6, 3, 99];
      const shot = async (name) => {
        await page.evaluate(() => {
          const g = window.__game, T = window.__THREE, p = window.__gu, W = g.world, gy = W.heightAt(p.x, p.z, p.y + 0.3);
          const cam = g.camera; cam.position.set(p.x + 3.2, gy + 1.4, p.z + 2.2); cam.lookAt(new T.Vector3(p.x, gy + 0.6, p.z));
          g.world.update(p.x, p.z); g.renderer.render(g.scene, cam);
        });
        await (await page.$('canvas')).screenshot({ path: path.join(shotDir, name + '.png') });
      };
      const stepTo = (sec) => page.evaluate((sec) => { const g = window.__game, p = window.__gu; let n = 0; while (n++ < sec * 60) { p.update(1 / 60, g.world); if (p.down === 0) break; } return { down: p.down, getUp: p.getUpT, rag: !!p.rag, asleep: p.rag?.asleep }; }, sec);
      await stepTo(0.25); await shot('gu-0-flying'); t = 0.25;
      // wait until it starts getting up
      for (let i = 0; i < 30; i++) { const st = await stepTo(0.25); if (st.getUp >= 0) break; }
      await shot('gu-1-start');
      await stepTo(0.3); await shot('gu-2-blend');
      await stepTo(0.4); await shot('gu-3-crouch');
      await stepTo(1.2); await shot('gu-4-rising');
      for (let i = 0; i < 20; i++) { const st = await stepTo(0.5); if (st.down === 0) break; }
      await page.evaluate(() => { const g = window.__game, p = window.__gu; for (let i = 0; i < 20; i++) p.update(1 / 60, g.world); });
      await shot('gu-5-standing');
      void t; void k; void marks;
      await page.evaluate(() => { for (const q of window.__game.peds) q.human.group.visible = true; });
    }
  }

  // ---------------- NV. people and traffic: drivers stop for people, can't-stop hits knock down, nobody inside a car ----------------
  if (want('NV')) res.NV = await page.evaluate(async () => {
    const g = window.__game, W = g.world, dt = 1 / 60, pl = g.player;
    const out = {};
    const insideCar = (p, o, m = 0.1) => { const c = Math.cos(o.h), s = Math.sin(o.h), dx = p.x - o.x, dz = p.z - o.z, lx = dx * c + dz * s, lz = -dx * s + dz * c; return Math.abs(lx) < o.halfL - m && Math.abs(lz) < o.halfW - m; };
    const pickCar = (used) => g.traffic.vehicles.filter((o) => !o.dead && o.ai && o.driver === 'ai' && !o.keep && o.type === 'car' && !o.ai.ref.edge.bridge && o.ai.ref.edge.len - o.ai.s > 70 && o.speed > 5 && !used.includes(o)).sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
    const used = [];
    const scen = async (name, dist, lying) => {
      // let traffic run a moment so cars are up to speed
      for (let i = 0; i < 30; i++) g.step(dt);
      const v = pickCar(used); if (!v) return { name, error: 'no car' }; used.push(v);
      const p = g.peds.find((q) => q.human.real && !q.cop && !q.task && q.down === 0 && Math.hypot(q.x - v.x, q.z - v.z) > 30 && !q.rag);
      if (!p) return { name, error: 'no ped' };
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      p.x = v.x + fx * dist; p.z = v.z + fz * dist; p.y = W.heightAt(p.x, p.z, 0.3); p.h = v.h + Math.PI / 2;
      p.fleeT = p.runT = p.angryT = 0;
      if (lying) { p.hit(fx * 3.2, fz * 3.2); p.killed = true; } else p.task = { kind: 'stand', x: p.x, z: p.z, h: p.h };
      const m = { name, startKmh: Math.round(v.speed * 3.6), minGap: 99, stopped: false, knocked: false, insideFrames: 0, ragInCarFrames: 0, aiSpeedAtHit: null };
      for (let f = 0; f < 60 * 8; f++) {
        if (!lying && p.down === 0 && !p.task) p.task = { kind: 'stand', x: p.x, z: p.z, h: p.h };
        g.step(dt); g.input.endFrame();
        const ahead = (p.x - v.x) * fx + (p.z - v.z) * fz - v.halfL;
        if (Math.abs(-(p.x - v.x) * fz + (p.z - v.z) * fx) < 2) m.minGap = Math.min(m.minGap, ahead);
        if (v.speed < 0.2 && ahead > -1) m.stopped = true;
        if (p.down > 0 && !lying && !m.knocked) { m.knocked = true; m.aiSpeedAtHit = Math.round(Math.hypot(v.vx, v.vz) * 3.6); }
        if (p.down === 0 && insideCar(p, v)) m.insideFrames++;
        if (p.rag && p.rag.p.some((q) => insideCar(q, v, 0.05) && q.y < v.y + 1.2)) m.ragInCarFrames++;
        if (f % 120 === 0) await new Promise((r) => setTimeout(r, 0));
      }
      p.task = null; m.minGap = +m.minGap.toFixed(2);
      return m;
    };
    out.standing25 = await scen('person standing in the lane 25 m ahead', 25, false);
    out.standing6 = await scen('person steps out 6 m ahead (can it stop?)', 6, false);
    out.lying30 = await scen('body lying in the lane 30 m ahead', 30, true);
    // ambient: 40 s of the normal game; nobody standing inside a car body, no limp body inside a car
    let frames = 0, overlap = 0, ragIn = 0; const worst = [];
    for (let f = 0; f < 60 * 40; f++) {
      g.step(dt); g.input.endFrame(); frames++;
      for (const p of g.peds) {
        if (p.dead) continue;
        for (const o of g.traffic.vehicles) {
          if (o.dead || o.type === 'heli' || Math.abs(o.x - p.x) > 6 || Math.abs(o.z - p.z) > 6 || Math.abs(o.y - p.y) > 1.5) continue;
          if (p.down === 0 && !p.task && insideCar(p, o, 0.15)) { overlap++; if (worst.length < 5) worst.push([p.copState || 'ped', o.driver, Math.round(Math.hypot(o.vx, o.vz) * 3.6)]); }
          if (p.rag && p.rag.p.some((q) => insideCar(q, o, 0.08) && q.y < o.y + 1.1)) ragIn++;
        }
      }
      if (f % 300 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    out.ambient = { secs: 40, peds: g.peds.length, cars: g.traffic.vehicles.length, standingInsideCarFrames: overlap, ragJointInCarFrames: ragIn, worst };
    return out;
  });

  // ---------------- PU. pile-up: a dozen cars driven into one another at once (isolated from the world) ----------------
  if (want('PU')) res.PU = await page.evaluate(() => {
    const g = window.__game, W = g.world, { Vehicle } = window.__dbg, P = window.__P, dt = 1 / 60;
    const save = { tv: g.traffic.vehicles, px: g.player.x, pz: g.player.z, peds: g.peds };
    W.boxContacts = () => []; W.resolveCircle = () => ({ hit: false, nx: 0, nz: 0 }); W.bridgeWall = () => null; W.heightAt = () => 0.08; W.surfaceAt = () => 'road';
    g.peds = [];
    const X0 = g.player.x + 4000, Z0 = g.player.z + 4000, out = [];
    for (let trial = 0; trial < 3; trial++) {
      const cars = [];
      const types = ['car', 'car', 'sport', 'auto', 'bus', 'car', 'bike', 'car', 'truck', 'car', 'police', 'car'];
      for (let i = 0; i < 12; i++) {
        const v = new Vehicle(types[i]); v.driver = 'player';
        const a = (i / 12) * Math.PI * 2 + trial * 0.3, r = 22 + (i % 3) * 4;
        v.x = X0 + Math.cos(a) * r; v.z = Z0 + Math.sin(a) * r; v.y = 0.08;
        v.h = a + Math.PI + (Math.random() - 0.5) * 0.5; const sp = (40 + Math.random() * 40) / 3.6;
        v.vx = Math.cos(v.h) * sp; v.vz = Math.sin(v.h) * sp; cars.push(v);
      }
      g.traffic.vehicles = cars; g.player.x = X0; g.player.z = Z0;
      const m = { trial, maxPen: 0, penOver20Frames: 0, endOverlaps: 0, air: 0, flips: 0, maxW: 0, nan: false, tele: 0 };
      for (let f = 0; f < 60 * 6; f++) {
        const p0 = cars.map((v) => [v.x, v.z]);
        for (const v of cars) v.drive(dt, f < 90 ? 0.5 : 0, f >= 90 ? 0.4 : 0, 0, false, W);
        g.vehicleCollisions(dt);
        let worst = 0; for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) worst = Math.max(worst, P.sat(cars[i], cars[j]));
        m.maxPen = Math.max(m.maxPen, worst); if (worst > 0.2) m.penOver20Frames++;
        cars.forEach((v, i) => { if (v.airborne) m.air++; m.maxW = Math.max(m.maxW, Math.abs(v.w)); if (!Number.isFinite(v.x + v.z + v.y + v.h)) m.nan = true; if (Math.hypot(v.x - p0[i][0], v.z - p0[i][1]) > Math.hypot(v.vx, v.vz) * dt * 2 + 0.5) m.tele++; });
      }
      for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) if (P.sat(cars[i], cars[j]) > 0.05) m.endOverlaps++;
      m.flips = cars.filter((v) => v.flipped).length; m.maxPen = +m.maxPen.toFixed(2); m.maxW = +m.maxW.toFixed(2);
      out.push(m);
    }
    delete W.boxContacts; delete W.resolveCircle; delete W.bridgeWall; delete W.heightAt; delete W.surfaceAt;
    g.traffic.vehicles = save.tv; g.player.x = save.px; g.player.z = save.pz; g.peds = save.peds;
    return out;
  });

  // ---------------- JP. over the flyover flat out (crest, down-ramp, landing) ----------------
  if (want('JP')) res.JP = await page.evaluate(() => {
    const g = window.__game, W = g.world, { Vehicle } = window.__dbg, dt = 1 / 60, out = [];
    const along = (b, s) => { const i = Math.max(1, b.cum.findIndex((c) => c >= s)); const A = b.pts[i - 1], B = b.pts[i]; const L = b.cum[i] - b.cum[i - 1] || 1, t = Math.min(1, Math.max(0, (s - b.cum[i - 1]) / L)); return { x: A[0] + (B[0] - A[0]) * t, z: A[1] + (B[1] - A[1]) * t, h: Math.atan2(B[1] - A[1], B[0] - A[0]) }; };
    const fb = W.bridges.filter((b) => b.hA === 0 || b.hB === 0).sort((a, b) => b.len - a.len)[0];
    if (!fb) return { error: 'no flyover' };
    for (const [type, kmh] of [['car', 130], ['sport', 180], ['bike', 140], ['bus', 80]]) {
      const v = new Vehicle(type); v.driver = 'player';
      const fwd = fb.hA === 0, s0 = fwd ? 3 : fb.len - 3, P0 = along(fb, s0);
      v.x = P0.x; v.z = P0.z; v.h = fwd ? P0.h : P0.h + Math.PI; v.y = W.deckY(fb, s0);
      const sp = kmh / 3.6; v.vx = Math.cos(v.h) * sp; v.vz = Math.sin(v.h) * sp;
      let air = 0, maxLand = 0, flips = 0, maxW = 0, sunk = 0, s = s0, t = 0, off = 0, maxTilt = 0;
      while (t < 25) {
        const q = W.bridgeS(fb, v.x, v.z); s = q.s;
        const ahead = along(fb, Math.min(fb.len, Math.max(0, s + (fwd ? 18 : -18))));
        const diff = Math.atan2(Math.sin(Math.atan2(ahead.z - v.z, ahead.x - v.x) - v.h), Math.cos(Math.atan2(ahead.z - v.z, ahead.x - v.x) - v.h));
        const im = v.drive(dt, Math.hypot(v.vx, v.vz) * 3.6 < kmh ? 1 : 0, 0, Math.max(-1, Math.min(1, diff * 2)), false, W);
        t += dt;
        if (v.airborne) air++; maxLand = Math.max(maxLand, v.landImpact); maxW = Math.max(maxW, Math.abs(v.w)); maxTilt = Math.max(maxTilt, Math.abs(v.roll), Math.abs(v.pitch));
        if (!v.airborne && v.y < W.heightAt(v.x, v.z, v.y) - 0.05) sunk++;
        if (q.d > fb.hw + 3) { off++; if ((fwd && s > fb.len - 5) || (!fwd && s < 5)) break; }
        if ((fwd && s > fb.len - 1) || (!fwd && s < 1)) { for (let k = 0; k < 90; k++) { v.drive(dt, 0, 0.3, 0, false, W); if (v.airborne) air++; maxLand = Math.max(maxLand, v.landImpact); } break; }
        void im;
      }
      if (v.flipped) flips++;
      out.push({ type, kmh, bridgeLen: Math.round(fb.len), done: Math.round(Math.abs(s - s0)), airFrames: air, maxLandImpact: +maxLand.toFixed(1), flipped: flips > 0, maxYaw: +maxW.toFixed(2), maxTilt: +maxTilt.toFixed(2), sunkFrames: sunk, leftDeckFrames: off });
    }
    return out;
  });

  // ---------------- SK. soak: minutes of the full game with the player driving about ----------------
  if (want('SK')) res.SK = await page.evaluate(async (secs) => {
    const g = window.__game, W = g.world, dt = 1 / 60, inp = g.input, pl = g.player;
    const v = g.traffic.vehicles.filter((o) => !o.dead && o.type === 'car' && !o.keep && o.driver === 'ai').sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
    if (v) g.enterVehicle(v);
    const m = { secs, nan: 0, vehUnderGround: 0, pedUnderGround: 0, pedFloat5cm: 0, maxYawAny: 0, yawOver6: 0, pedInCar: 0, ragInWall: 0, ragdolls: 0, gotUp: 0, msPerStep: 0, worst: [] };
    let steerT = 0, steer = 0, stuckT = 0, revT = 0, ms = 0; const seenRag = new Set(), wasDown = new Map();
    for (let f = 0; f < secs * 60; f++) {
      if (v && pl.vehicle !== v && !v.wrecked) g.enterVehicle(v);
      steerT -= dt; if (steerT <= 0) { steerT = 0.6 + Math.random() * 2; steer = Math.random() < 0.5 ? 0 : Math.random() < 0.5 ? -1 : 1; }
      if (v) { if (Math.hypot(v.vx, v.vz) < 1.2) stuckT += dt; else stuckT = 0; if (stuckT > 2.5) { revT = 1.5; stuckT = 0; } revT -= dt; }
      inp.keys.clear(); inp.keys.add(revT > 0 ? 's' : 'w'); if (steer < 0) inp.keys.add('a'); if (steer > 0) inp.keys.add('d');
      const t0 = performance.now(); g.step(dt); ms += performance.now() - t0; inp.endFrame();
      for (const o of g.traffic.vehicles) {
        if (o.dead) continue;
        if (!Number.isFinite(o.x + o.z + o.y + o.h)) m.nan++;
        if (o.type !== 'heli' && !o.airborne && o.y < W.heightAt(o.x, o.z, o.y) - 0.06) { m.vehUnderGround++; if (m.worst.length < 6) m.worst.push(['vehLow', o.type, o.driver, Math.round(o.x), Math.round(o.z), +(o.y - W.heightAt(o.x, o.z, o.y)).toFixed(2)]); }
        const aw = Math.abs(o.w); m.maxYawAny = Math.max(m.maxYawAny, aw); if (aw > 6.01) m.yawOver6++;
      }
      for (const p of g.peds) {
        if (p.dead) continue;
        if (!Number.isFinite(p.x + p.z + p.y)) m.nan++;
        if (p.down === 0 && !p.task && p.human.group.visible) {
          const gy = W.heightAt(p.x, p.z, p.y);
          if (p.y < gy - 0.03) m.pedUnderGround++;
          else if (p.y > gy + 0.05 && p.y < gy + 0.6) m.pedFloat5cm++;
          for (const o of g.traffic.vehicles) { if (o.dead || o.type === 'heli' || Math.abs(o.x - p.x) > 6 || Math.abs(o.z - p.z) > 6 || Math.abs(o.y - p.y) > 1.5) continue; const c = Math.cos(o.h), sn = Math.sin(o.h), dx = p.x - o.x, dz = p.z - o.z; if (Math.abs(dx * c + dz * sn) < o.halfL - 0.15 && Math.abs(-dx * sn + dz * c) < o.halfW - 0.15) m.pedInCar++; }
        }
        if (p.rag) { seenRag.add(p); if (W.resolveCircle({ x: p.rag.hips.x, z: p.rag.hips.z }, 0.08, p.rag.hips.y).hit) m.ragInWall++; }
        if (wasDown.get(p) && p.down === 0 && seenRag.has(p)) m.gotUp++;
        wasDown.set(p, p.down > 0);
      }
      if (f % 300 === 0) await new Promise((r) => setTimeout(r, 0));
    }
    inp.keys.clear();
    m.ragdolls = seenRag.size; m.msPerStep = +(ms / (secs * 60)).toFixed(2); m.maxYawAny = +m.maxYawAny.toFixed(2);
    return m;
  }, Math.max(60, +rdSecsArg));

  // ---------------- RD. random drive in the real city ----------------
  if (want('RD')) res.RD = await page.evaluate(async (secs) => {
    const g = window.__game, W = g.world, P = window.__P, dt = 1 / 60, inp = g.input, pl = g.player;
    const v = g.traffic.vehicles.filter((o) => !o.dead && o.type === 'car' && !o.keep && o.driver === 'ai').sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
    if (!v) return { error: 'no car' };
    g.enterVehicle(v);
    const m = { frames: 0, airFrames: 0, spuriousAir: 0, teleports: 0, maxYaw: 0, yawOver3: 0, wallPenOver15: 0, carPenOver30: 0, maxCarPen: 0, maxWallPen: 0, flips: 0, groundErrOver5: 0, maxGroundErr: 0, nan: false, crashes: 0, distKm: 0, stuckEvents: 0, maxKmh: 0, worst: [] };
    let steerT = 0, steer = 0, stuckT = 0, revT = 0, last = [v.x, v.z], wasFlip = false;
    const N = Math.round(secs / dt);
    for (let f = 0; f < N; f++) {
      if (pl.vehicle !== v) { if (!v.wrecked) g.enterVehicle(v); else break; }
      steerT -= dt; if (steerT <= 0) { steerT = 0.6 + Math.random() * 2.2; steer = Math.random() < 0.45 ? 0 : Math.random() < 0.5 ? -1 : 1; }
      const sp = Math.hypot(v.vx, v.vz);
      if (sp < 1.2) stuckT += dt; else stuckT = 0;
      if (stuckT > 2.5 && revT <= 0) { revT = 1.6; stuckT = 0; m.stuckEvents++; }
      revT -= dt;
      inp.keys.clear();
      if (revT > 0) inp.keys.add('s'); else inp.keys.add('w');
      if (steer < 0) inp.keys.add('a'); if (steer > 0) inp.keys.add('d');
      if (Math.random() < 0.004) inp.keys.add(' ');
      const p0 = [v.x, v.z], y0 = v.y;
      g.step(dt); inp.endFrame();
      m.frames++;
      const d = Math.hypot(v.x - p0[0], v.z - p0[1]); m.distKm += d / 1000;
      if (d > Math.hypot(v.vx, v.vz) * dt * 2 + 0.35) { m.teleports++; if (m.worst.length < 6) m.worst.push(['tele', Math.round(v.x), Math.round(v.z), +d.toFixed(2)]); }
      if (!Number.isFinite(v.x + v.z + v.y + v.h + v.vx + v.vz)) { m.nan = true; break; }
      m.maxKmh = Math.max(m.maxKmh, sp * 3.6);
      if (v.airborne) {
        m.airFrames++;
        // flat ground under it and no big landing / blast: a hop that should not have happened
        const gy = W.heightAt(v.x, v.z, v.y);
        if (v.y - gy < 0.5 && Math.abs(W.heightAt(p0[0], p0[1], y0) - gy) < 0.05) { m.spuriousAir++; if (m.worst.length < 12) m.worst.push(['hop', Math.round(v.x), Math.round(v.z), +v.vy.toFixed(2)]); }
      } else {
        const ge = Math.abs(v.y - W.heightAt(v.x, v.z, v.y)); m.maxGroundErr = Math.max(m.maxGroundErr, ge); if (ge > 0.05) m.groundErrOver5++;
      }
      const aw = Math.abs(v.w); m.maxYaw = Math.max(m.maxYaw, aw); if (aw > 3) m.yawOver3++;
      const wp = P.wallPen(W, v); m.maxWallPen = Math.max(m.maxWallPen, wp); if (wp > 0.15) { m.wallPenOver15++; if (m.worst.length < 12) m.worst.push(['wall', Math.round(v.x), Math.round(v.z), +wp.toFixed(2)]); }
      for (const o of g.traffic.vehicles) if (o !== v && !o.dead && Math.abs(o.x - v.x) < 12 && Math.abs(o.z - v.z) < 12 && Math.abs(o.y - v.y) < 2) {
        const cp = P.sat(v, o); m.maxCarPen = Math.max(m.maxCarPen, cp); if (cp > 0.3) m.carPenOver30++;
      }
      if (v.flipped && !wasFlip) m.flips++; wasFlip = v.flipped;
      if (v.lastImpact === g.t) m.crashes++;
      if (f % 600 === 0) await new Promise((r) => setTimeout(r, 0));
      last = [v.x, v.z];
    }
    void last;
    inp.keys.clear();
    for (const k of ['maxYaw', 'maxCarPen', 'maxWallPen', 'maxGroundErr', 'distKm', 'maxKmh']) m[k] = +m[k].toFixed(2);
    return m;
  }, +rdSecsArg);

  res.consoleErrors = errs.slice(0, 10);
  const fmt = (o) => Array.isArray(o) ? '[\n' + o.map((x) => '  ' + JSON.stringify(x)).join(',\n') + '\n ]' : o && typeof o === 'object' ? '{ ' + Object.entries(o).map(([k, x]) => k + ': ' + (Array.isArray(x) ? fmt(x) : JSON.stringify(x))).join(', ') + ' }' : JSON.stringify(o);
  for (const [k, x] of Object.entries(res)) console.log(k + ' ' + fmt(x));
} finally { await browser.close(); server.close(); }
