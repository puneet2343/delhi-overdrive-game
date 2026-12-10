// Incoming-fire direction test: an armed gunman at front / right / behind / left / up high fires at the player;
// logs where the damage arc points and saves a picture of each. Usage: node tools/fire-probe.mjs <outDir> <shotDir>
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'fireshots'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4334);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4334/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play'); await sleep(3500);
  await page.evaluate(() => {
    const g = window.__game; g.introT = -1; g.police.addStar = () => {}; g.crime = () => {};
    g.playerHp = 1e9; g.hurtPlayer = ((f) => function (d, x, z, y) { g.playerHp = 1e9; return f.call(g, 0.0001, x, z, y); })(g.hurtPlayer);
  });
  const cases = [['front', 0, 0], ['right', Math.PI / 2, 0], ['behind', Math.PI, 0], ['left', -Math.PI / 2, 0], ['front_high', 0.4, 9]];
  for (const [name, rel, up] of cases) {
    const r = await page.evaluate((rel, up) => {
      const g = window.__game, pl = g.player;
      for (const p of g.peds) if (p.angryT > 0) { p.angryT = 0; }
      const p = g.peds.find((q) => !q.dead && q.down === 0 && !q.task && !q.cop);
      if (!p) return 'no ped';
      g.camYaw = pl.h; g.camIdle = 0;
      const a = pl.h + rel;
      p.x = pl.x + Math.cos(a) * 14; p.z = pl.z + Math.sin(a) * 14; p.y = (pl.y ?? 0) + up;
      p.armed = true; p.angryT = 99; p.shootCool = 0; p.fleeT = 0; p.runT = 0; p.keepDist = 99;
      window.__gm = p;
      return 'ok';
    }, rel, up);
    if (r !== 'ok') { console.log(name, r); continue; }
    await sleep(2600);
    const st = await page.evaluate(() => {
      const g = window.__game, p = window.__gm;
      const arcs = [...document.querySelectorAll('#dmgdir i')].filter((e) => +e.style.opacity > 0.05).map((e) => ({ rot: Math.round(parseFloat(e.style.transform.replace('rotate(', '')) * 57.3), cls: e.className, op: +(+e.style.opacity).toFixed(2) }));
      const rel = Math.round(Math.atan2(Math.sin(Math.atan2(p.z - g.player.z, p.x - g.player.x) - g.camYaw), Math.cos(Math.atan2(p.z - g.player.z, p.x - g.player.x) - g.camYaw)) * 57.3);
      return { shooterRelDeg: rel, arcs, gun: !!p.gun?.visible, firedAgo: +(g.t - p.firedAt).toFixed(2) };
    });
    console.log(name, JSON.stringify(st));
    await page.screenshot({ path: `${shotDir}/${name}.png` });
    await page.evaluate(() => { window.__gm.angryT = 0; window.__gm.armed = false; });
    await sleep(1500);
  }
  console.log('errors', errs.length, errs.slice(0, 5).join(' | '));
} finally { await browser.close(); server.close(); }
