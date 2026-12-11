// Getting in / out of cars (carseat.ts), stepped frame by frame (1/30 s) in hidden Chrome on the real GPU.
// Scenarios per car model: player from the passenger side (nearest front door -> sit -> slide across), from the
// driver's side, driver's door blocked (in by the passenger door; out across and by the passenger door), jacking an
// NPC driver, a police crew getting out, an NPC getting in to drive. Checks: no position jumps (teleports), right door,
// right seat, figure shown while hidden on foot, door shut at the end. Side-view screenshots of each stage.
// Usage: node tools/ride-probe.mjs <outDir> <shotDir> [models: ciaz,polo,...|all] [scenarios: P,D,B,J,C,N]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'shots', modelArg = 'ciaz', scenArg = 'P,D,B,J,C,N'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const ALL = [['car', 'ciaz'], ['car', 'wagonr'], ['car', 'polo'], ['car', 'superb'], ['car', 'fortuner'], ['car', 'endeavour'], ['car', 'sclass'],
  ['car', 'rangerover'], ['car', 'gclass'], ['car', 'bmw7'], ['car', 'rolls'], ['car', 'urus'], ['sport', 'lambo'], ['sport', 'bmw'], ['sport', 'merc'], ['police', 'dpolice']];
const models = modelArg === 'all' ? ALL : modelArg.split(',').map((m) => ALL.find((a) => a[1] === m) ?? ['car', m]);
const scen = scenArg.split(',');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(outDir, '.' + p);
  if (!f.startsWith(path.resolve(outDir))) { res.writeHead(403).end(); return; }
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(4361);
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, protocolTimeout: 900000,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 960, height: 540 });
  await page.goto('http://localhost:4361/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 });
  await page.click('#play');
  await sleep(3000);
  await page.evaluate(() => {
    const g = window.__game; cancelAnimationFrame(g.raf); g.introT = -1;
    const T = window.__THREE;
    // a side camera on one car (the game camera is overridden after each step for the pictures)
    window.__look = (v, side, dist = 5.2) => {
      const c = Math.cos(v.h), s = Math.sin(v.h), lx = 0.2, lz = side * dist;
      g.camera.position.set(v.x + lx * c - lz * s, v.y + 1.7, v.z + lx * s + lz * c);
      g.camera.lookAt(v.x, v.y + 0.85, v.z); g.camera.updateMatrixWorld(); g.renderer.render(g.scene, g.camera);
    };
    window.__mk = (type, file, dx = 0) => {
      const { Vehicle, forceModel } = window.__dbg, pl = g.player;
      const ref = g.traffic.vehicles.filter((q) => q.type !== 'heli' && !q.dead).sort((a, b) => Math.hypot(a.x - pl.x, a.z - pl.z) - Math.hypot(b.x - pl.x, b.z - pl.z))[0];
      forceModel(file); const nv = new Vehicle(type);
      const h = ref.h, fx = Math.cos(h), fz = Math.sin(h);
      nv.x = ref.x - fx * (9 + dx); nv.z = ref.z - fz * (9 + dx); nv.h = h; nv.y = ref.y; nv.driver = null;
      for (const o of [...g.traffic.vehicles]) if (o !== nv && o !== ref && !o.keep && Math.hypot(o.x - nv.x, o.z - nv.z) < 16) g.traffic.remove(o);
      g.traffic.vehicles = g.traffic.vehicles.filter((q) => !q.dead);
      for (const p of g.peds) if (!p.dead && Math.hypot(p.x - nv.x, p.z - nv.z) < 9) { p.dead = true; g.scene.remove(p.human.group); }
      g.traffic.vehicles.push(nv); g.scene.add(nv.group); nv.setDriver(null); nv.ai = null; nv.sync(g.t);
      return nv;
    };
    window.__at = (v, lx, lz) => { const c = Math.cos(v.h), s = Math.sin(v.h); return { x: v.x + lx * c - lz * s, z: v.z + lx * s + lz * c }; };
  });
  for (const [type, file] of models) {
    for (const sc of scen) {
      const r = await page.evaluate(async (type, file, sc) => {
        const g = window.__game, pl = g.player;
        // reset: on foot, nothing in progress
        if (pl.vehicle) { g.exitVehicle(); }
        g.cab = null; g.cabHide = false; g.boarding = null;
        // no chase going on from an earlier scenario
        for (const q of [...g.police.chasers, ...g.police.leaving]) g.traffic.remove(q);
        g.police.chasers = []; g.police.leaving = []; g.police.stars = 0; g.police.respondT = 999;
        for (const p of g.peds) if (p.cop && p.copCar) { p.dead = true; g.scene.remove(p.human.group); }
        g.traffic.vehicles = g.traffic.vehicles.filter((q) => !q.dead);
        const v = window.__mk(type, file);
        if (v.model !== file) return { file, sc, skip: 'model not loaded: ' + v.model };
        const ds = Math.sign(v.driverSeat().z) || 1;
        const out = { after: 0, file, sc, model: v.model, doors: v.doors.length, events: [], maxJump: 0, jumpAt: '', shots: [] };
        const ev = (s) => { if (out.events[out.events.length - 1] !== s) out.events.push(s); };
        out.imgs = [];
        const snap = (name, side, dist) => { window.__look(v, side, dist); out.imgs.push([name, g.renderer.domElement.toDataURL('image/jpeg', 0.72)]); return name; };
        let blocker = null;
        if (sc === 'B') {   // a car parked tight along the driver's side
          const { Vehicle, forceModel } = window.__dbg; forceModel('ciaz'); blocker = new Vehicle('car');
          const q = window.__at(v, 0, ds * (v.halfW + 1.15)); blocker.x = q.x; blocker.z = q.z; blocker.h = v.h; blocker.y = v.y; blocker.driver = null;
          g.traffic.vehicles.push(blocker); g.scene.add(blocker.group); blocker.sync(g.t);
          blocker.x = q.x + (blocker.halfW - 0.95) * -Math.sin(v.h) * ds; // keep a ~0.25 m gap whatever its width
        }
        if (sc === 'J') { v.setDriver('ai'); for (let i = 0; i < 3; i++) { g.step(1 / 30); } out.jackLookWas = v.seatLook; }
        // start position: 3.2 m off the chosen side
        const side = sc === 'D' || sc === 'J' ? ds : -ds;
        const st = window.__at(v, 0.4, side * 3.2); pl.x = st.x; pl.z = st.z; pl.y = v.y; pl.h = v.h + Math.PI;
        for (let i = 0; i < 4; i++) g.step(1 / 30);
        const shotsAt = {};
        let prev = { x: pl.x, z: pl.z }, frames = 0, seatedAt = -1;
        const track = (lbl) => {
          const j = Math.hypot(pl.x - prev.x, pl.z - prev.z);
          if (j > out.maxJump) { out.maxJump = j; out.jumpAt = lbl; }
          if (j > 0.5 && !out.big) out.big = { lbl, from: prev, to: { x: pl.x, z: pl.z }, downT: g.downT, busted: g.bustedT, veh: !!pl.vehicle, stars: g.police.stars,
            peds: g.peds.filter((p) => !p.dead && Math.hypot(p.x - pl.x, p.z - pl.z) < 3).map((p) => [p.human.real?.name, +Math.hypot(p.x - pl.x, p.z - pl.z).toFixed(2), p.cop, p.down]),
            cars: g.traffic.vehicles.filter((o) => !o.dead && Math.hypot(o.x - pl.x, o.z - pl.z) < 6).map((o) => [o.model, +Math.hypot(o.vx, o.vz).toFixed(1), o.driver]) };
          prev = { x: pl.x, z: pl.z };
        };
        if (sc === 'C' || sc === 'N') {
          // C: police crew get out; N: an NPC walks up and gets in to drive
          if (sc === 'C') {
            if (v.type !== 'police') return { ...out, skip: 'not a police car' };
            v.setDriver('police'); g.police.chasers.push(v); v.deployed = false; v.crewOut = false;
            // the second officer is seated while the car is out of sight (as it drives up)
            const away = window.__at(v, 75, -ds * 4); pl.x = away.x; pl.z = away.z;
            for (let i = 0; i < 8; i++) { g.step(1 / 30); }
            const far = window.__at(v, 0.4, -ds * 9); pl.x = far.x; pl.z = far.z;
            for (let i = 0; i < 4; i++) { g.step(1 / 30); }
            // a parked patrol car with its crew (out of the police AI: nobody drives it off), they get out and,
            // with no chase on, walk back and get in again
            g.police.chasers = g.police.chasers.filter((q) => q !== v); v.ai = null;
            out.passengerFigure = g.cabin.hasRider(v, 'P');
            out.driverLook = v.seatLook;
            g.deployCrew(v);
          } else {
            const P = g.peds.find((p) => !p.dead && !p.cop && !p.task && Math.hypot(p.x - v.x, p.z - v.z) < 60) ?? g.peds.find((p) => !p.dead && !p.cop && !p.task);
            const q = window.__at(v, 3.5, -ds * 2.6); P.x = q.x; P.z = q.z; P.away = true; P.sync();
            out.npc = P.human.real?.name;
            g.duties.board(P, v, v.driverDoor, true);
            window.__npc = P;
          }
          const watch = [];
          const lastPos = new Map();
          for (let f = 0; f < 600; f++) {
            g.step(1 / 30); frames++;
            const ride = g.cabin.rides.find((q) => q.v === v);
            if (ride) ev(ride.dir + ':' + ride.way.id + ':' + ride.stages[ride.i]);
            if (f % 15 === 0) (out.trace ??= []).push([f, +Math.hypot(v.vx, v.vz).toFixed(1), v.driver, v.deployed, v.crewOut, g.police.stars,
              ...g.cabin.rides.filter((q) => q.v === v).map((q) => q.way.id + q.stages[q.i]),
              ...(sc === 'N' ? [window.__npc.task?.phase, +Math.hypot(window.__npc.x - v.x, window.__npc.z - v.z).toFixed(1), window.__npc.dead] : g.peds.filter((p) => p.copCar === v).map((p) => (p.dead ? 'x' : '') + p.copState + (p.task ? ':' + p.task.kind : '')))]);
            for (const p of g.peds) {
              if (p.dead || (sc === 'C' ? p.copCar !== v : p !== window.__npc)) continue;
              const lp = lastPos.get(p);
              if (lp) { const j = Math.hypot(p.x - lp.x, p.z - lp.z); if (j > out.maxJump) { out.maxJump = j; out.jumpAt = 'ped f' + f; } }
              else { const c = Math.cos(v.h), s = Math.sin(v.h), dx = p.x - v.x, dz = p.z - v.z; watch.push({ first: [+(dx * c + dz * s).toFixed(2), +(-dx * s + dz * c).toFixed(2)], f }); }
              lastPos.set(p, { x: p.x, z: p.z });
            }
            if ([12, 24, 36, 48, 60, 72].includes(f) && (ride || sc === 'N')) snap(`${file}_${sc}_${String(f).padStart(3, '0')}`, sc === 'C' ? -ds : -ds, sc === 'C' ? 7 : 5.2);
            if (sc === 'N' && v.driver === 'ai') { ev('driving'); if (seatedAt < 0) seatedAt = f; if (f > seatedAt + 15) break; }
            if (sc === 'C' && f > 150 && !g.cabin.rides.some((q) => q.v === v) && !v.deployed) { ev('crew back in'); if (++out.after > 20) break; }
          }
          out.appear = watch; out.frames = frames;
          out.seatFigure = !!v.seatLook; out.doorsOpen = v.doors.filter((d) => !d.gone && d.ang > 0.08).map((d) => d.key);
          if (sc === 'C') out.officersOut = g.peds.filter((p) => !p.dead && p.copCar === v).map((p) => p.human.real?.name);
          if (sc === 'N') out.driverLookAfter = v.seatLook;
          v.setDriver(null); g.police.chasers = g.police.chasers.filter((q) => q !== v);
          g.traffic.remove(v); if (blocker) g.traffic.remove(blocker); g.traffic.vehicles = g.traffic.vehicles.filter((q) => !q.dead);
          return out;
        }
        // the player: in
        g.startBoarding(v);
        out.way = g.cab ? g.cab.way.id + (g.cab.shuffle ? '+slide' : '') : 'none';
        out.toast = document.querySelector('#toast')?.textContent;
        let f = 0, peds0 = g.peds.length;
        for (; f < 700; f++) {
          g.step(1 / 30);
          const c = g.cab, ride = g.cabin.rides.find((q) => q.v === v && q.holder.userData.look === window.__dbg?.Vehicle?.playerModel);
          ev(c ? c.phase + (c.ride && c.phase === 'ride' ? ':' + c.ride.stages[c.ride.i] : '') : pl.vehicle ? 'driving' : 'foot');
          track('in f' + f + ' ' + (c?.phase ?? ''));
          // nobody visible (walking body hidden and no seated figure)?
          if (g.cabHide && !(c?.ride?.holder?.visible)) out.invisible = (out.invisible ?? 0) + 1;
          const key = c ? c.phase + (c.ride ? c.ride.stages[c.ride.i] : '') : '';
          if (c && !shotsAt[key] && (c.phase === 'open' || c.phase === 'step' || c.phase === 'ride' || c.phase === 'jack')) { shotsAt[key] = 1; snap(`${file}_${sc}_in_${f}_${key}`, side); }
          if (pl.vehicle === v) break;
        }
        out.inFrames = f;
        out.seated = pl.vehicle === v && v.driver === 'player';
        if (sc === 'J') out.jacked = g.peds.filter((p) => p.human.real?.name === out.jackLookWas && Math.hypot(p.x - v.x, p.z - v.z) < 15).map((p) => [p.dead ? 'DEAD' : 'ok', p.task?.kind ?? p.state ?? '', +Math.hypot(p.x - v.x, p.z - v.z).toFixed(1)]);
        for (let i = 0; i < 20; i++) { g.step(1 / 30); track('settle'); }
        out.doorsAfterIn = v.doors.filter((d) => !d.gone && d.ang > 0.08).map((d) => d.key);
        snap(`${file}_${sc}_seated`, side);
        // out
        if (!pl.vehicle) { out.fail = 'not seated: ' + JSON.stringify({ cab: g.cab?.phase, t: g.cab?.t }); g.traffic.remove(v); if (blocker) g.traffic.remove(blocker); g.traffic.vehicles = g.traffic.vehicles.filter((q) => !q.dead); return out; }
        out.carMovedIn = +Math.hypot(v.vx, v.vz).toFixed(2);
        { const c = Math.cos(v.h), s2 = Math.sin(v.h); out.nearAtExit = g.peds.filter((p) => !p.dead && Math.hypot(p.x - v.x, p.z - v.z) < 4).map((p) => { const dx = p.x - v.x, dz = p.z - v.z; return [p.human.real?.name, +(dx * c + dz * s2).toFixed(2), +(-dx * s2 + dz * c).toFixed(2), p.task?.kind ?? '']; }); }
        g.startExit();
        out.outWay = g.cab ? g.cab.way.id + (g.cab.shuffle ? '+slide' : '') : 'none (' + (document.querySelector('#toast')?.textContent ?? '') + ')';
        const sideOut = g.cab ? g.cab.way.side : side;
        const shotsOut = {};
        let k = 0;
        for (; k < 400; k++) {
          g.step(1 / 30);
          const c = g.cab;
          ev(c ? 'x' + c.phase + (c.ride && c.phase === 'ride' ? ':' + c.ride.stages[c.ride.i] : '') : pl.vehicle ? 'driving' : 'foot');
          track('out f' + k + ' ' + (c?.phase ?? ''));
          if (g.cabHide && !(c?.ride?.holder?.visible)) out.invisible = (out.invisible ?? 0) + 1;
          const key = c ? c.phase + (c.ride ? c.ride.stages[c.ride.i] : '') : '';
          if (c && !shotsOut[key]) { shotsOut[key] = 1; snap(`${file}_${sc}_out_${k}_${key}`, sideOut); }
          if (!c && !pl.vehicle) break;
          if (c?.phase === 'ride' && Math.hypot(v.vx, v.vz) > 1 && !out.carMoved) out.carMoved = [k, +Math.hypot(v.vx, v.vz).toFixed(2), g.traffic.vehicles.filter((o) => o !== v && !o.dead && Math.hypot(o.x - v.x, o.z - v.z) < 7).map((o) => o.model + ':' + Math.hypot(o.vx, o.vz).toFixed(1))];
        }
        for (let i = 0; i < 30; i++) g.step(1 / 30);
        out.outFrames = k;
        out.onFoot = !pl.vehicle;
        out.doorsAfterOut = v.doors.filter((d) => !d.gone && d.ang > 0.08).map((d) => d.key);
        const cc = Math.cos(v.h), ss = Math.sin(v.h), dx = pl.x - v.x, dz = pl.z - v.z;
        out.standAt = [+(dx * cc + dz * ss).toFixed(2), +(-dx * ss + dz * cc).toFixed(2)];
        g.traffic.remove(v); if (blocker) g.traffic.remove(blocker); g.traffic.vehicles = g.traffic.vehicles.filter((q) => !q.dead);
        return out;
      }, type, file, sc);
      // the pictures named in r.shots were rendered during the run; re-render them now would differ, so take
      // one final picture per scenario of the current frame only when asked
      for (const [n, url] of r.imgs ?? []) fs.writeFileSync(path.join(shotDir, n + '.jpg'), Buffer.from(url.split(',')[1], 'base64'));
      delete r.imgs; delete r.shots;
      results.push(r);
      console.log(JSON.stringify(r));
    }
  }
  fs.writeFileSync(path.join(shotDir, 'ride-results.json'), JSON.stringify(results, null, 1));
  if (errs.length) console.log('ERRORS', JSON.stringify(errs.slice(0, 10)));
  else console.log('console errors: 0');
} finally { await browser.close(); server.close(); }
