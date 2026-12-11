// Road / flyover geometry probe (hidden browser, no window):
//  A. surface data: footpath quads, centre lines on ROAD_Y, footpath coverage beside roads
//  B. mesh vs collider: rays cast down at the drawn meshes must hit where world.heightAt() says the ground is
//  C. a car driven up, over and down the flyover (deck contact, airborne frames, spin rate, barrier scrapes)
//  D. a car rammed into the side of the ramp at ground level (must stop, not climb / pass through / spin away)
//  E. a car crossing a 15 cm kerb onto the footpath (hops = airborne frames)
//  F. ground level under the girder stays ground level (no snapping up to the deck)
//  + screenshots: footpath, kerb, junction, flyover side / under / on the deck.
// Usage: node tools/road-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'road-shots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(d); });
}).listen(4353);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 900000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4353/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play');
  await new Promise((r) => setTimeout(r, 3000));
  const R = await page.evaluate(() => {
    const g = window.__game, W = g.world, T = window.__THREE, { Vehicle } = window.__dbg;
    cancelAnimationFrame(g.raf); g.raf = 0;
    const ROAD_Y = 0.08, PATH_Y = 0.23, out = {};
    const quads = new Set(); for (const c of W.pathGrid.cells.values()) for (const q of c) quads.add(q);
    out.footpathQuads = quads.size;
    // ---- A. surface data
    let cN = 0, cBad = 0, sN = 0, sPath = 0; const badAt = [];
    for (const rd of W.map.roads) {
      if (!rd.d || rd.b) continue;
      for (let i = 1; i < rd.p.length; i++) {
        const [ax, az] = rd.p[i - 1], [bx, bz] = rd.p[i], L = Math.hypot(bx - ax, bz - az);
        for (let t = 2; t < L - 2; t += 6) {
          const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L, nx = -(bz - az) / L, nz = (bx - ax) / L;
          cN++; const h = W.heightAt(x, z, ROAD_Y); if (Math.abs(h - ROAD_Y) > 0.005) { cBad++; if (badAt.length < 5) badAt.push([Math.round(x), Math.round(z), +h.toFixed(2)]); }
          for (const sd of [-1, 1]) { sN++; if (Math.abs(W.groundAt(x + nx * sd * (rd.w / 2 + 1.6), z + nz * sd * (rd.w / 2 + 1.6)) - PATH_Y) < 0.005) sPath++; }
        }
      }
    }
    out.A = { centreSamples: cN, centreNotRoadY: cBad, badAt, sideSamples: sN, footpathCoveragePct: +(100 * sPath / sN).toFixed(1) };
    // ---- B. mesh vs collider (near the start + along the flyover)
    const ray = new T.Raycaster(); const down = new T.Vector3(0, -1, 0);
    const meshes = []; W.group.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) meshes.push(o); });
    const cast = (x, z, y0) => { ray.set(new T.Vector3(x, y0 + 0.8, z), down); ray.far = 1.6; const h = ray.intersectObjects(meshes, false)[0]; return h ? h.point.y : null; };
    const diffs = [], miss = []; let worst = null;
    const check = (x, z, y0, kind) => {
      const y = cast(x, z, y0); if (y === null) { miss.push(kind); return; }
      const d = y - y0; diffs.push(Math.abs(d));
      if (Math.abs(d) > 0.02) { const bk = (window.__bad ??= {}); const key = kind + ' ' + d.toFixed(2); bk[key] = (bk[key] || 0) + 1; }
      if (!worst || Math.abs(d) > Math.abs(worst.d)) worst = { kind, x: Math.round(x), z: Math.round(z), d: +d.toFixed(3) };
    };
    const px = g.player.x, pz = g.player.z;
    let nRoads = 0;
    for (const rd of W.map.roads) {
      if (!rd.d || rd.b || nRoads > 40) continue;
      const near = rd.p.some((p) => Math.hypot(p[0] - px, p[1] - pz) < 300); if (!near) continue; nRoads++;
      for (let i = 1; i < rd.p.length; i++) {
        const [ax, az] = rd.p[i - 1], [bx, bz] = rd.p[i], L = Math.hypot(bx - ax, bz - az);
        for (let t = 3; t < L - 3; t += 15) {
          const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L, nx = -(bz - az) / L, nz = (bx - ax) / L;
          for (const [o, kind] of [[0, 'centre'], [rd.w / 2 - 0.5, 'lane edge'], [rd.w / 2 + 0.6, 'kerb top'], [rd.w / 2 + 1.8, 'footpath'], [rd.w / 2 + 4.5, 'beyond']]) {
            for (const sd of [-1, 1]) { const qx = x + nx * sd * o, qz = z + nz * sd * o; check(qx, qz, W.heightAt(qx, qz, ROAD_Y), kind); }
          }
        }
      }
    }
    for (const b of W.bridges) for (let s = 3; s < b.len - 3; s += 8) {
      const p = { x: 0, z: 0, dx: 1, dz: 0 }; const i = b.cum.findIndex((c) => c >= s); const A = b.pts[Math.max(0, i - 1)], B = b.pts[Math.max(1, i)];
      const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1, t = (s - b.cum[Math.max(0, i - 1)]) / L; p.x = A[0] + (B[0] - A[0]) * t; p.z = A[1] + (B[1] - A[1]) * t;
      const nx = -(B[1] - A[1]) / L, nz = (B[0] - A[0]) / L, y = W.deckY(b, s);
      for (const o of [0, b.hw - 1.2, -(b.hw - 1.2)]) check(p.x + nx * o, p.z + nz * o, W.heightAt(p.x + nx * o, p.z + nz * o, y), 'deck');
    }
    // inside the Parliament fence: what is drawn there (lawn / path / floor heights)
    const est = W.estate, hist = {};
    if (est) {
      const f = est.fenceLine; let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of f) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
      const inPoly = (x, z) => { let ins = false; for (let i = 0, j = f.length - 1; i < f.length; j = i++) { const [xi, zi] = f[i], [xj, zj] = f[j]; if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) ins = !ins; } return ins; };
      for (let x = x0; x < x1; x += 9) for (let z = z0; z < z1; z += 9) {
        if (!inPoly(x, z)) continue;
        const y0 = W.heightAt(x, z, 0.08); ray.set(new T.Vector3(x, y0 + 0.8, z), down); ray.far = 1.6;
        const h = ray.intersectObjects(meshes, false)[0]; const k = h ? h.point.y.toFixed(2) : 'none';
        hist[k] = (hist[k] || 0) + 1;
        if (h) check(x, z, y0, 'estate');
      }
    }
    diffs.sort((a, b) => a - b);
    const byKind = {};
    out.B = { rays: diffs.length, missed: miss.length, missKinds: [...new Set(miss)].slice(0, 6), median: +(diffs[diffs.length >> 1] ?? 0).toFixed(3), over2cm: diffs.filter((d) => d > 0.02).length, worst, estateHitHeights: hist, badByKind: window.__bad };
    // ---- C. drive over the flyover
    const dt = 1 / 60;
    const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const along = (b, s) => { const i = Math.max(1, b.cum.findIndex((c) => c >= s)); const A = b.pts[i - 1], B = b.pts[i]; const L = b.cum[i] - b.cum[i - 1] || 1, t = Math.min(1, Math.max(0, (s - b.cum[i - 1]) / L)); return { x: A[0] + (B[0] - A[0]) * t, z: A[1] + (B[1] - A[1]) * t, h: Math.atan2(B[1] - A[1], B[0] - A[0]) }; };
    const mk = () => { const v = new Vehicle('car'); v.driver = 'player'; return v; };
    const place = (v, x, z, h, y) => { v.x = x; v.z = z; v.h = h; v.y = y; v.vx = v.vz = v.vy = 0; v.w = 0; v.speed = 0; v.airborne = false; };
    out.C = [];
    const fb = W.bridges.filter((b) => b.hA === 0 || b.hB === 0).sort((a, b) => b.len - a.len)[0];
    if (fb) {
      for (const kmh of [50, 90]) {
        const fwd = fb.hA === 0, s0 = fwd ? 3 : fb.len - 3, P0 = along(fb, s0), v = mk();
        place(v, P0.x, P0.z, fwd ? P0.h : P0.h + Math.PI, W.deckY(fb, s0));
        let s = s0, maxOff = 0, air = 0, maxW = 0, maxDeckErr = 0, scrapes = 0, top = 0, t = 0;
        while (t < 40) {
          const sp = Math.hypot(v.vx, v.vz) * 3.6;
          const ahead = along(fb, Math.min(fb.len, Math.max(0, s + (fwd ? 14 : -14))));
          let want = Math.atan2(ahead.z - v.z, ahead.x - v.x); const diff = angle(want - v.h);
          v.drive(dt, sp < kmh ? 0.7 : 0, sp > kmh + 8 ? 0.4 : 0, Math.max(-1, Math.min(1, diff * 2.2)), false, W);
          t += dt;
          const q = W.bridgeS(fb, v.x, v.z); s = q.s;
          if (q.d > fb.hw + 3) break;            // left the bridge (ran off its end onto the road)
          if (v.airborne) air++;
          maxW = Math.max(maxW, Math.abs(v.w));
          if (q.d > fb.hw - 1.4) scrapes++;
          maxOff = Math.max(maxOff, q.d);
          if (!v.airborne) maxDeckErr = Math.max(maxDeckErr, Math.abs(v.y - W.deckY(fb, s)));
          top = Math.max(top, v.y);
          if ((fwd && s > fb.len - 2) || (!fwd && s < 2)) break;
        }
        out.C.push({ kmh, bridgeLen: Math.round(fb.len), distDone: Math.round(fwd ? s - s0 : s0 - s), secs: +t.toFixed(1), topY: +top.toFixed(2), airborneFrames: air, maxYawRate: +maxW.toFixed(2), maxDeckErr: +maxDeckErr.toFixed(3), maxOffCentre: +maxOff.toFixed(2), barrierScrapeFrames: scrapes });
      }
    }
    // ---- D. ram the ramp side at ground level
    const ramp = [...W.solids.cells.values()].flat().find((s) => s.ramp && s.top > 2.5);
    out.D = null;
    if (ramp) {
      // a fill stretch with clear flat ground (no footpath, no solid) 6 m out from its wall
      let b = null, q = null, P = null, nx = 0, nz = 0, st = 0;
      for (const bb of W.bridges) for (let s = 0; s < bb.len && !b; s += 3) {
        const y = W.deckY(bb, s) - 0.08; if (y < 2 || y > 5.5) continue;
        const PP = along(bb, s);
        for (const sd of [1, -1]) {
          const ux = -Math.sin(PP.h) * sd, uz = Math.cos(PP.h) * sd, o = bb.hw + 7;
          let ok = true; for (let d = bb.hw + 1.5; d <= o + 1; d += 0.5) { const x = PP.x + ux * d, z = PP.z + uz * d; if (W.solidAt(x, z, 1.2) || Math.abs(W.groundAt(x, z) - 0.23) < 0.01) { ok = false; break; } }
          if (ok && !b) { b = bb; q = { s }; P = PP; nx = ux; nz = uz; st = o; }
        }
      }
      const res = [];
      for (const kmh of (b ? [30, 60] : [])) {
        const v = mk(); place(v, P.x + nx * st, P.z + nz * st, Math.atan2(-nz, -nx), W.groundAt(P.x + nx * st, P.z + nz * st));
        v.vx = -nx * kmh / 3.6; v.vz = -nz * kmh / 3.6; v.speed = kmh / 3.6;
        let minD = Infinity, maxY = 0, maxW = 0, air = 0;
        for (let k = 0; k < 240; k++) { v.drive(dt, 0.5, 0, 0, false, W); const d = W.bridgeS(b, v.x, v.z).d; minD = Math.min(minD, d); maxY = Math.max(maxY, v.y); maxW = Math.max(maxW, Math.abs(v.w)); if (v.airborne) air++; }
        res.push({ kmh, deckThere: +W.deckY(b, q.s).toFixed(2), wallAt: +b.hw.toFixed(2), closestCentre: +minD.toFixed(2), passedThrough: minD < b.hw - 0.2, maxY: +maxY.toFixed(2), maxYawRate: +maxW.toFixed(2), airborneFrames: air, endSpeed: +(Math.hypot(v.vx, v.vz) * 3.6).toFixed(1) });
      }
      out.D = res;
    }
    // ---- E. kerb crossing near the start
    {
      const rd = W.map.roads.filter((r) => r.d && !r.b && r.w >= 8).sort((a, b) => Math.hypot(a.p[0][0] - px, a.p[0][1] - pz) - Math.hypot(b.p[0][0] - px, b.p[0][1] - pz))[0];
      const [ax, az] = rd.p[0], [bx, bz] = rd.p[1], L = Math.hypot(bx - ax, bz - az), mx = (ax + bx) / 2, mz = (az + bz) / 2, nx = -(bz - az) / L, nz = (bx - ax) / L;
      const res = [];
      for (const sd of [1, -1]) for (const kmh of [15, 35, 60]) {
        const v = mk(), h = Math.atan2(nz * sd, nx * sd); place(v, mx, mz, h, ROAD_Y);
        v.vx = Math.cos(h) * kmh / 3.6; v.vz = Math.sin(h) * kmh / 3.6; v.speed = kmh / 3.6;
        let air = 0, maxY = 0, maxW = 0, landedOn = 0;
        for (let k = 0; k < 90; k++) { v.drive(dt, 0.25, 0, 0, false, W); if (v.airborne) air++; maxY = Math.max(maxY, v.y); maxW = Math.max(maxW, Math.abs(v.w)); }
        landedOn = W.groundAt(v.x, v.z);
        res.push({ side: sd, kmh, groundUnder: +W.groundAt(mx + nx * sd * (rd.w / 2 + 1.5), mz + nz * sd * (rd.w / 2 + 1.5)).toFixed(2), airborneFrames: air, maxY: +maxY.toFixed(2), endY: +v.y.toFixed(2), endGround: +landedOn.toFixed(2), maxYawRate: +maxW.toFixed(2) });
      }
      out.E = { road: rd.n || rd.k, w: rd.w, res };
    }
    // ---- F. under the girder: ground stays ground
    {
      let n = 0, bad = 0;
      for (const b of W.bridges) for (let s = 0; s < b.len; s += 4) {
        if (W.deckY(b, s) < 5) continue;
        const P = along(b, s);
        for (const o of [0, b.hw - 1, -(b.hw - 1)]) { const x = P.x - Math.sin(P.h) * o, z = P.z + Math.cos(P.h) * o; n++; if (W.heightAt(x, z, ROAD_Y) > 0.5) bad++; }
      }
      out.F = { samples: n, snappedToDeck: bad };
    }
    // ---- G. people: run the game 15 s, feet vs the surface under them (footpath 0.23 / road 0.08 / lawn)
    {
      let n = 0, sunk = 0, floating = 0, onPath = 0, worstSink = 0, worstFloat = 0;
      for (let k = 0; k < 360; k++) {
        g.step(1 / 60);
        if (k % 30 !== 29) continue;
        for (const p of g.peds) {
          if (p.down > 0 || p.dead || !p.human.group.visible) continue;
          const gy = W.heightAt(p.x, p.z, p.y), d = p.y - gy; n++;
          if (Math.abs(gy - PATH_Y) < 0.005) onPath++;
          if (d < -0.03) { sunk++; worstSink = Math.min(worstSink, d); }
          if (d > 0.03 && d < 0.5) { floating++; worstFloat = Math.max(worstFloat, d); }
        }
      }
      out.G = { samples: n, onFootpathPct: +(100 * onPath / Math.max(1, n)).toFixed(1), sunkOver3cm: sunk, worstSink: +worstSink.toFixed(3), floatingOver3cm: floating, worstFloat: +worstFloat.toFixed(3) };
    }
    // ---- shots: camera spots for the node side
    const spots = [];
    const pr = W.map.roads.filter((r) => r.d && !r.b && r.w >= 8).sort((a, b) => Math.hypot(a.p[0][0] - px, a.p[0][1] - pz) - Math.hypot(b.p[0][0] - px, b.p[0][1] - pz))[0];
    {
      const [ax, az] = pr.p[0], [bx, bz] = pr.p[1], L = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / L, uz = (bz - az) / L, nx = -uz, nz = ux, o = pr.w / 2 + 1.6;
      spots.push({ name: '1-footpath-eye', from: [ax + nx * o, PATH_Y + 1.6, az + nz * o], to: [ax + nx * o + ux * 30, 0.8, az + nz * o + uz * 30] });
      spots.push({ name: '2-kerb-low', from: [ax + nx * (pr.w / 2 - 1.2) + ux * 2, 0.45, az + nz * (pr.w / 2 - 1.2) + uz * 2], to: [ax + nx * (pr.w / 2 + 0.3) + ux * 10, 0.1, az + nz * (pr.w / 2 + 0.3) + uz * 10] });
      spots.push({ name: '3-junction-aerial', from: [ax - ux * 10 + nx * 25, 30, az - uz * 10 + nz * 25], to: [ax, 0, az] });
    }
    if (fb) {
      // girder span with a pier, seen from the side at ground level; the fill / abutment; under the deck; on the deck
      let sG = null, sF = null;
      for (let s = 0; s < fb.len; s += 2) { const y = W.deckY(fb, s) - 0.08; if (sF === null && y > 2.5 && y < 5) sF = s; if (sG === null && y > 6.5) sG = s; }
      const at = (s, o, y) => { const P = along(fb, s); return [P.x - Math.sin(P.h) * o, y, P.z + Math.cos(P.h) * o]; };
      if (sG !== null) {
        spots.push({ name: '4-flyover-side', from: at(sG + 20, fb.hw + 28, 2.2), to: at(sG + 20, 0, 4) });
        spots.push({ name: '5-under-girder', from: at(sG + 30, fb.hw + 4, 1.7), to: at(sG + 60, -2, 3.5) });
      }
      if (sF !== null) spots.push({ name: '6-ramp-fill', from: at(sF + 5, fb.hw + 14, 1.8), to: at(sF - 25, 0, 1.5) });
      const sm = fb.len / 2;
      spots.push({ name: '7-on-deck', from: at(sm - 25, 1.5, W.deckY(fb, sm - 25) + 1.5), to: at(sm + 30, 0, W.deckY(fb, sm + 30) + 0.5) });
    }
    window.__spots = spots;
    return out;
  });
  console.log(JSON.stringify(R, null, 1));
  const n = await page.evaluate(() => window.__spots.length);
  for (let i = 0; i < n; i++) {
    const name = await page.evaluate((i) => {
      const g = window.__game, T = window.__THREE, s = window.__spots[i];
      const cam = g.camera; cam.position.set(...s.from); cam.lookAt(new T.Vector3(...s.to));
      g.world.update(s.from[0], s.from[2]);
      g.renderer.render(g.scene, cam);
      return s.name;
    }, i);
    const el = await page.$('canvas');
    await el.screenshot({ path: path.join(shotDir, name + '.png') });
  }
  console.log('console errors:', errs.length, errs.slice(0, 5));
} finally { await browser.close(); server.close(); }
