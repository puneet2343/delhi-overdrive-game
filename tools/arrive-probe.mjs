// Police arrival, stepped frame by frame (1/30 s) in hidden Chrome on the real GPU. A wanted level on foot at a few
// spots; logs for each patrol car: where it appears (seen or not, on a road), time off the road, bumps into things,
// where and how it stops (distance to you, on the footpath / grass, angle, gap to the other cars), when and how the
// officers get out (appear inside the car's doors, not out of thin air). Pictures of the arrival.
// Usage: node tools/arrive-probe.mjs <outDir> <shotDir> [spots: 0,1,2] [stars]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'shots', spotArg = '0,1,2', starArg = '2'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(4362);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 1200000,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// spots: by the start, on Kartavya Path, inside Connaught Place-side streets
const SPOTS = [null, [-900, -1500], [-300, -1200], [-1700, -2200], [-600, -2400], [-1200, -1300], [-200, -1000]];
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 960, height: 540 });
  await page.goto('http://localhost:4362/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play'); await sleep(3000);
  await page.evaluate(() => { const g = window.__game; cancelAnimationFrame(g.raf); g.introT = -1; });
  for (const si of spotArg.split(',').map(Number)) {
    const r = await page.evaluate((spot, stars, si) => {
      const g = window.__game, pl = g.player, P = g.police, W = g.world;
      if (pl.vehicle) g.exitVehicle();
      for (const q of [...P.chasers, ...P.leaving]) g.traffic.remove(q);
      P.chasers = []; P.leaving = []; P.stars = 0; g.bustedT = -1; g.downT = -1; P.bustT = 0; P.evadeT = 0;
      for (const p of g.peds) if (p.cop && p.copCar) { p.dead = true; g.scene.remove(p.human.group); }
      g.traffic.vehicles = g.traffic.vehicles.filter((q) => !q.dead);
      if (spot) {
        // on the footpath beside the nearest road to the spot
        const nr = W.nearestRoad(spot[0], spot[1], 200);
        pl.x = spot[0]; pl.z = spot[1];
        if (nr) {   // on the footpath beside it
          const sg = nr.seg, L = Math.hypot(sg.bx - sg.ax, sg.bz - sg.az) || 1, nx = -(sg.bz - sg.az) / L, nz = (sg.bx - sg.ax) / L;
          pl.x = nr.x + nx * (sg.hw + 1.5); pl.z = nr.z + nz * (sg.hw + 1.5);
        }
      }
      pl.y = W.heightAt(pl.x, pl.z, 0);
      g.playerHp = 1e9; g.hurtPlayer = () => {};
      for (let i = 0; i < 90; i++) g.step(1 / 30);   // let traffic settle around the new spot
      const imgs = [], out0 = {};
      const snapAt = (name, x, z, tx, tz, h = 2.2) => { g.camera.position.set(x, W.groundAt(x, z) + h, z); g.camera.lookAt(tx, W.groundAt(tx, tz) + 0.8, tz); g.camera.updateMatrixWorld(); g.renderer.render(g.scene, g.camera); imgs.push([name, g.renderer.domElement.toDataURL('image/jpeg', 0.72)]); };
      { const r = W.nearestRoad(pl.x, pl.z, 40); out0.road = r ? { dist: +r.dist.toFixed(1), k: r.seg.road.k, b: r.seg.road.b, hw: r.seg.hw, gy: +W.groundAt(pl.x, pl.z).toFixed(1), ry: +W.heightAt(r.x, r.z, 99).toFixed(1) } : null;
        out0.stop0 = P.curbStop({ x: pl.x + 100, z: pl.z, h: 0 }, pl.x, pl.z, 0); P.stops = new WeakMap(); }
      out0.removed = [];
      if (!g.traffic.__wrapped) { const rm = g.traffic.remove.bind(g.traffic); g.traffic.__wrapped = true; g.traffic.remove = (v) => { if (v.type === 'police' && window.__probeOn) window.__removed.push([Math.round(Math.hypot(v.x - g.player.x, v.z - g.player.z)), +Math.hypot(v.vx, v.vz).toFixed(1), P.pulled.has(v), Math.round(P.left.get(v) ?? -1), JSON.stringify(P.progress.get(v)), P.chasers.includes(v), v.deployed, new Error().stack.split('\n')[2]?.trim().slice(0, 60)]); return rm(v); }; }
      window.__removed = out0.removed; window.__probeOn = true;
      P.addStar(stars);
      const info = new Map(), copsSeen = new Map(), out = { ...out0, spot: si, at: [Math.round(pl.x), Math.round(pl.z)], cars: [], cops: [], respond: +P.respondT.toFixed(1) };
      let f = 0, deployedAll = -1;
      for (; f < 30 * 120; f++) {
        g.step(1 / 30);
        pl.x = pl.x; // the player stays put (no input)
        for (const v of P.chasers) {
          let I = info.get(v);
          const d = Math.hypot(v.x - pl.x, v.z - pl.z), sp = Math.hypot(v.vx, v.vz);
          if (!I) {
            I = { id: info.size, model: v.model, f, d0: Math.round(d), seen0: !g.hiddenAt(v.x, v.z), road0: W.onRoad(v.x, v.z, 0), offRoad: 0, offRoadNear: 0, bumps: 0, maxSp: 0, prevSp: sp, stuck: 0, path: [] };
            info.set(v, I);
          }
          const onR = W.onRoad(v.x, v.z, 0.5);
          if (!onR) { if (d > 40) I.offRoad += 1 / 30; else I.offRoadNear += 1 / 30; }
          if (I.prevSp - sp > 4) I.bumps++;   // >120 m/s^2 deceleration in a frame: hit something
          I.prevSp = sp; I.maxSp = Math.max(I.maxSp, sp);
          if (I.id <= 1 && f - I.f === 2) {
            I.diag = W.edgesNear(pl.x, pl.z, 130).slice(0, 12).map((e) => { const q = e.pts[Math.floor(e.pts.length / 2)]; const r = P.roadTo(v, e, e.len / 2, q[0], q[1]); return e.id + (e.oneway ? 'o' : '') + ':' + r.length; }).join(' ');
            P.stops.delete(v); const st0 = P.curbStop(v, pl.x, pl.z, 0); I.diag += ' | cs0 ' + (st0 ? 'OK' : 'null') + ' why=' + (v.why ?? '') + ' near=' + W.edgesNear(pl.x, pl.z, 130).map((e) => e.id).join(',') + ' pl=' + Math.round(pl.x) + ',' + Math.round(pl.z);
            const ce = P.nearestEdge(v.x, v.z, 12); I.diag += ' | car edge ' + (ce ? ce.e.id + (ce.e.oneway ? 'o' : '') + ' a' + ce.e.a + ' b' + ce.e.b + ' outs b:' + W.nodes[ce.e.b].out.length : 'none');
          }
          if (I.id <= 1 && f - I.f < 3 && v.path) (I.plan0 ??= []).push(v.path.slice(0, 12).map((q) => Math.round(q.x) + ',' + Math.round(q.z)).join(' '));
          if (I.id <= 1 && f % 10 === 0 && (I.dbg ??= []).length < 80) { const q = v.path[0], st = P.stops?.get?.(v); I.dbg.push([((f - I.f) / 30).toFixed(1), Math.round(v.x), Math.round(v.z), q ? Math.round(q.x) + ',' + Math.round(q.z) : '-', v.path.length, onR ? 'r' : W.surfaceAt(v.x, v.z, v.y)[0], +sp.toFixed(1), Math.round(v.h * 57.3), P.pulled.has(v) ? 'P' : '', st ? Math.round(st.x) + ',' + Math.round(st.z) : 'nostop', v.why ?? '', v.reverseT > 0 ? 'REV' : ''].join(' ')); }
          if (f % 5 === 0) (I.track ??= []).push([v.x, v.z, onR ? 0 : 1]);
          if (f % 90 === 0 && v.path?.length) (I.plans ??= []).push(v.path.map((q) => [q.x, q.z]));
          if (f % 30 === 0) I.path.push([Math.round(d), +sp.toFixed(1), onR ? 'r' : W.surfaceAt(v.x, v.z, v.y)[0]]);
          if (v.deployed && I.deployF === undefined) {
            I.deployF = f; I.stopD = +d.toFixed(1); I.stopSurf = W.surfaceAt(v.x, v.z, v.y);
            const toP = Math.atan2(pl.z - v.z, pl.x - v.x); I.stopAng = Math.round(Math.abs(((v.h - toP + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * 57.3);
            I.gaps = P.chasers.filter((o) => o !== v && o.deployed).map((o) => +Math.hypot(o.x - v.x, o.z - v.z).toFixed(1));
            I.seenAtStop = !g.hiddenAt(v.x, v.z);
            if (!I.shot) { I.shot = 1; const a = Math.atan2(v.z - pl.z, v.x - pl.x) + 0.7; snapAt(`s${si}_car${I.id}_stop`, pl.x + Math.cos(a) * 3, pl.z + Math.sin(a) * 3, v.x, v.z); }
          }
          if (I.deployF !== undefined && f === I.deployF + 45) snapAt(`s${si}_car${I.id}_out`, v.x + Math.cos(v.h + 1.2) * 8, v.z + Math.sin(v.h + 1.2) * 8, v.x, v.z, 1.8);
        }
        for (const p of g.peds) {
          if (!p.cop || !p.copCar || p.dead || copsSeen.has(p)) continue;
          const v = p.copCar, c = Math.cos(v.h), s = Math.sin(v.h), dx = p.x - v.x, dz = p.z - v.z;
          copsSeen.set(p, 1);
          out.cops.push({ car: info.get(v)?.id, f, local: [+(dx * c + dz * s).toFixed(2), +(-dx * s + dz * c).toFixed(2)], halfW: +v.halfW.toFixed(2), carSp: +Math.hypot(v.vx, v.vz).toFixed(2) });
        }
        if (f % 150 === 0) (out.trace ??= []).push([f / 30, P.stars, +P.respondT.toFixed(1), P.chasers.length, g.bustedT >= 0 ? 'B' : '', Math.round(pl.x), Math.round(pl.z)]);
        if (P.stars === 0 && f > 30) { out.ended = 'stars 0 at ' + (f / 30).toFixed(1) + 's busted=' + g.bustedT; break; }
        if (P.chasers.length && P.chasers.every((v) => v.deployed) && deployedAll < 0) deployedAll = f;
        if (deployedAll > 0 && f > deployedAll + 150) break;
      }
      out.frames = f; out.chasers = P.chasers.length; window.__probeOn = false;
      { // top-down map: roads grey, each car's track (red off the road), its planned routes thin, you blue
        const S = 1.6, R = 330, cv = document.createElement('canvas'); cv.width = cv.height = Math.round(R * 2 * S);
        const c = cv.getContext('2d'), X = (x) => (x - pl.x + R) * S, Z = (z) => (z - pl.z + R) * S;
        c.fillStyle = '#e8eee0'; c.fillRect(0, 0, cv.width, cv.height);
        c.lineCap = 'round'; c.lineJoin = 'round';
        for (const rd of W.map.roads) { c.strokeStyle = rd.b ? '#b0a090' : '#999'; c.lineWidth = rd.w * S; c.beginPath(); rd.p.forEach((q, i) => (i ? c.lineTo(X(q[0]), Z(q[1])) : c.moveTo(X(q[0]), Z(q[1])))); c.stroke(); }
        const cols = ['#d00', '#06c', '#090', '#c60', '#909', '#088', '#660', '#555', '#f0a'];
        [...info.values()].forEach((I, n) => {
          const col = cols[n % cols.length];
          c.globalAlpha = 0.35; c.lineWidth = 1;
          for (const pl2 of (I.plans ?? []).slice(0, 6)) { c.strokeStyle = col; c.beginPath(); pl2.forEach((q, i) => (i ? c.lineTo(X(q[0]), Z(q[1])) : c.moveTo(X(q[0]), Z(q[1])))); c.stroke(); }
          c.globalAlpha = 1;
          for (const q of I.track ?? []) { c.fillStyle = q[2] ? '#000' : col; c.fillRect(X(q[0]) - 1.5, Z(q[1]) - 1.5, 3, 3); }
          const t0 = I.track?.[0]; if (t0) { c.fillStyle = col; c.font = '14px sans-serif'; c.fillText('car' + I.id, X(t0[0]) + 4, Z(t0[1]) - 4); }
        });
        c.fillStyle = '#00f'; c.beginPath(); c.arc(X(pl.x), Z(pl.z), 5, 0, 7); c.fill();
        imgs.push([`s${si}_map`, cv.toDataURL('image/png')]);
      }
      out.cars = [...info.values()].map((I) => { const { prevSp, shot, track, plans, ...rest } = I; if (I.id <= 1) { const ne = P.nearestEdge(track[0][0], track[0][1], 12); rest.edge0 = ne ? [ne.e.id, ne.e.oneway, Math.round(ne.s), Math.round(ne.e.len), +ne.d.toFixed(1)] : null; } rest.offRoad = +rest.offRoad.toFixed(1); rest.offRoadNear = +rest.offRoadNear.toFixed(1); rest.maxSp = +rest.maxSp.toFixed(1); rest.path = rest.path.filter((_, i) => i % 3 === 0).map((q) => q.join('/')).join(' '); return rest; });
      out.copStates = g.peds.filter((p) => p.cop && p.copCar && !p.dead).map((p) => p.copState + (p.task ? ':' + p.task.kind : ''));
      out.imgs = imgs;
      return out;
    }, SPOTS[si], +starArg, si);
    for (const [n, url] of r.imgs ?? []) fs.writeFileSync(path.join(shotDir, n + (url.startsWith('data:image/png') ? '.png' : '.jpg')), Buffer.from(url.split(',')[1], 'base64'));
    delete r.imgs;
    console.log(JSON.stringify(r, null, 0));
  }
  console.log(errs.length ? 'ERRORS ' + JSON.stringify(errs.slice(0, 8)) : 'console errors: 0');
} finally { await browser.close(); server.close(); }
