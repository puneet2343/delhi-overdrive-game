// Police arrival / officer AI / crowd reaction test on the real GPU (hidden Chrome). Logs spawn visibility,
// how the police arrive, stop, get out and engage, civilians' reactions to gunfire, and saves pictures.
// Usage: node tools/police-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'policeshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4351);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4351/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.$eval('#play', (b) => b.click()); await sleep(4000);
  // instrument: where new people / cars appear (in view or not)
  await page.evaluate(() => {
    const g = window.__game; g.introT = -1;
    window.__log = { pedIn: 0, pedOut: 0, carIn: 0, carOut: 0, copSpawn: [] };
    const ap = g.addPed.bind(g);
    g.addPed = (a, b, unseen) => { const n = g.peds.length; ap(a, b, unseen); if (unseen && g.peds.length > n) { const p = g.peds[g.peds.length - 1]; g.hiddenAt(p.x, p.z) ? window.__log.pedOut++ : window.__log.pedIn++; } };
    const so = g.traffic.spawnOne.bind(g.traffic);
    g.traffic.spawnOne = (...a) => { const v = so(...a); if (v) { const vis = !g.hiddenAt(v.x, v.z); vis ? window.__log.carIn++ : window.__log.carOut++; if (v.type === 'police' && a[5]) window.__log.copSpawn.push({ d: Math.round(Math.hypot(v.x - g.player.x, v.z - g.player.z)), vis }); } return v; };
  });
  console.log('walk 25 s (population turnover)'); await sleep(25000);
  // ---- gunfire: count reactions of people near a shot
  const react = await page.evaluate(async () => {
    const g = window.__game, pl = g.player;
    const near = g.peds.filter((p) => !p.cop && p.down === 0 && Math.hypot(p.x - pl.x, p.z - pl.z) < 60);
    g.crime = () => {};
    g.onShot(pl.x, pl.z);
    const out = [];
    for (const t of [0.1, 0.5, 1.0, 2.0, 3.5]) {
      await new Promise((r) => setTimeout(r, t * 1000 - (out.length ? [0.1, 0.5, 1.0, 2.0, 3.5][out.length - 1] * 1000 : 0)));
      const c = { t, waiting: 0, cover: 0, cower: 0, flee: 0, run: 0, calm: 0 };
      for (const p of near) { if (p.reactIn > 0) c.waiting++; else if (p.cowering) c.cower++; else if (p.coverT > 0) c.cover++; else if (p.fleeT > 0) c.flee++; else if (p.runT > 0) c.run++; else c.calm++; }
      out.push(c);
    }
    return { n: near.length, out };
  });
  console.log('gunfire reactions', JSON.stringify(react));
  await page.screenshot({ path: `${shotDir}/crowd_after_shot.png` });
  // ---- cars: people a car is about to reach decide for themselves (not everyone dodges)
  const cars = await page.evaluate(async () => {
    const g = window.__game, pl = g.player;
    const ps = g.peds.filter((p) => !p.cop && p.down === 0 && !p.task && Math.hypot(p.x - pl.x, p.z - pl.z) < 120).slice(0, 40);
    const kinds = {};
    for (const p of ps) { p.carCool = 0; p.carIn = 0; p.fleeT = 0; p.seeCar(p.x - Math.cos(p.h) * 14, p.z - Math.sin(p.h) * 14, Math.cos(p.h), Math.sin(p.h), 1.4); const k = p.carIn > 0 ? p.carKind : 'unseen'; kinds[k] = (kinds[k] || 0) + 1; }
    const ins = ps.filter((p) => p.carIn > 0).map((p) => +p.carIn.toFixed(2));
    await new Promise((r) => setTimeout(r, 1600));
    const after = { flee: 0, frozen: 0, calm: 0 };
    for (const p of ps) { if (p.fleeT > 0 || p.runT > 0) after.flee++; else if (p.surrenderT > 0) after.frozen++; else after.calm++; }
    return { n: ps.length, kinds, reactS: ins.sort((a, b) => a - b), after };
  });
  console.log('car approach (from behind, 1.4 s away)', JSON.stringify(cars));
  // ---- police: two stars, unarmed, standing still on foot; quick call-out for the test
  await page.evaluate(() => {
    const g = window.__game; g.police.addStar(2); g.police.respondT = 2; window.__t0 = g.t; window.__firstShot = null;
    window.__fire = { shots: 0, hits: 0 };
    const tr = g.effects.tracer.bind(g.effects); g.effects.tracer = (...a) => { window.__fire.shots++; return tr(...a); };
    const hp = g.hurtPlayer.bind(g); g.hurtPlayer = (...a) => { window.__fire.hits++; return hp(...a); };
  });
  const pstate = () => page.evaluate(() => {
    const g = window.__game, pl = g.player, P = g.police;
    const cops = g.peds.filter((p) => p.cop && !p.dead && p.copCar);
    for (const p of cops) if (p.firedAt > window.__t0 && window.__firstShot === null) window.__firstShot = { t: +(p.firedAt - window.__t0).toFixed(1), state: p.copState, seeT: +p.seeT.toFixed(2) };
    return {
      t: +(g.t - window.__t0).toFixed(1), stars: P.stars, respond: +Math.max(0, P.respondT).toFixed(1), hp: Math.round(g.playerHp),
      cars: P.chasers.map((v) => `${Math.round(Math.hypot(v.x - pl.x, v.z - pl.z))}m@${Math.hypot(v.vx, v.vz).toFixed(1)}${v.deployed ? 'D' : ''}${v.crewOut ? 'O' : ''}`).join(' '),
      cops: cops.map((p) => `${p.copState}${p.task ? '(' + p.task.kind + ')' : ''}/${p.copRole}${p.known ? 'K' : ''}:${Math.round(Math.hypot(p.x - pl.x, p.z - pl.z))}m see${p.seeT.toFixed(1)}${p.gun?.visible ? 'G' + p.raise.toFixed(1) : ''}${p.radioT > 0 ? 'R' : ''}s${p.stress.toFixed(1)}`).join(' '),
      first: window.__firstShot, fire: window.__fire,
    };
  });
  let shotCover = false, armedAt = -1;
  for (let i = 0; i < 80; i++) {
    await sleep(1000);
    const s = await pstate(); console.log(JSON.stringify(s));
    if (!shotCover && /cover/.test(s.cops)) {
      shotCover = true;
      await page.evaluate(() => { const g = window.__game, p = g.peds.find((q) => q.cop && q.copState === 'cover'); if (!p) return; const pl = g.player; g.camYaw = Math.atan2(p.z - pl.z, p.x - pl.x); });
      await sleep(600); await page.screenshot({ path: `${shotDir}/officers_cover.png` });
    }
    // phase B: once they are out and walking up to arrest, draw a pistol: they should fall back to cover and fire
    if (armedAt < 0 && /approach/.test(s.cops)) { armedAt = i; console.log('-- player draws a pistol'); await page.evaluate(() => { const g = window.__game; g.bustedT = -1; g.arsenal.select('pistol', true); }); }
    if (s.first && i > armedAt + 6 && armedAt >= 0) break;
  }
  // close-ups: put the camera by the patrol car with officers out
  for (const [name, st] of [['officer_closeup', 'cover'], ['officer_engage', 'engage']]) {
    const ok = await page.evaluate((st) => {
      const g = window.__game, p = g.peds.find((q) => q.cop && !q.dead && q.copCar && (q.copState === st || q.copState === 'cover'));
      if (!p) return false;
      const pl = g.player; const a = Math.atan2(pl.z - p.z, pl.x - p.x) + 0.5;
      pl.x = p.x + Math.cos(a) * 7; pl.z = p.z + Math.sin(a) * 7; g.camYaw = Math.atan2(p.z - pl.z, p.x - pl.x) - 0.25; return true;
    }, st);
    if (ok) { await sleep(900); await page.screenshot({ path: `${shotDir}/${name}.png` }); }
  }
  // ---- you run far away: they should walk back, get in, and come after you
  await page.evaluate(() => { const g = window.__game; g.playerHp = 100; const pl = g.player; const v = g.police.chasers[0]; if (!v) return; const a = Math.atan2(pl.z - v.z, pl.x - v.x); pl.x += Math.cos(a) * 110; pl.z += Math.sin(a) * 110; });
  for (let i = 0; i < 14; i++) { await sleep(1000); const s = await pstate(); console.log('away', JSON.stringify(s)); }
  console.log('spawns', JSON.stringify(await page.evaluate(() => window.__log)));
  console.log('fps', await page.evaluate(() => Math.round(window.__game.fpsAvg ?? 0)));
  console.log('errors', errs.length, errs.slice(0, 5).join(' | '));
} finally { await browser.close(); server.close(); }
