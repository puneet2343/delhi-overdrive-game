// NPC / duty test on the real GPU (hidden Chrome): police pickets, gate guards, errands, ghost-driving check,
// uniforms and liveries. Logs what everyone is doing over time and saves pictures.
// Usage: node tools/npc-probe.mjs <outDir> <shotDir> [secs]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'npcshots', secsArg = '70'] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4332);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4332/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 }); await page.click('#play'); await sleep(3500);
  const info = await page.evaluate(() => {
    const g = window.__game; g.introT = -1; g.police.addStar = () => {}; g.crime = () => {};
    return { why: g.duties.why, posts: g.duties.posts.map((p) => ({ kind: p.kind, name: p.name, x: Math.round(p.x), z: Math.round(p.z), d: Math.round(Math.hypot(p.x - g.player.x, p.z - g.player.z)) })) };
  });
  console.log('posts', JSON.stringify(info));
  const state = () => page.evaluate(() => {
    const g = window.__game, D = g.duties;
    const ghosts = g.traffic.vehicles.filter((v) => !v.dead && !v.driver && v.type !== 'heli' && Math.hypot(v.vx, v.vz) > 1.5).length;
    const moving = g.traffic.vehicles.filter((v) => !v.dead && v.driver && Math.hypot(v.vx, v.vz) > 1).length;
    return {
      t: Math.round(g.t), fps: Math.round(g.fpsAvg ?? 0), ghosts, moving,
      officers: D.posts.reduce((a, p) => a + p.officers.filter((o) => !o.dead).length, 0),
      checks: D.posts.filter((p) => p.check).map((p) => p.check.phase),
      errands: D.errands.map((e) => `${e.kind}:${e.stage}:${e.crew.map((c) => (c.p.dead ? 'in' : c.p.task?.kind ?? 'free')).join('/')}`),
      liveries: g.traffic.vehicles.filter((v) => v.livery).map((v) => v.livery).join(','),
      tasks: g.peds.filter((p) => p.task).length,
      stuck: g.traffic.vehicles.filter((v) => !v.dead && v.ai && v.driver === 'ai' && Math.hypot(v.vx, v.vz) < 0.3).map((v) => (v.ai.hold ? 'H' : v.ai.stop ? 'S' : v.ai.wait > 0 ? 'W' : '.') + Math.round(Math.hypot(v.x - g.player.x, v.z - g.player.z))).join(' '),
    };
  });
  const N = +secsArg;
  for (let i = 0; i < N; i += 5) { await sleep(5000); console.log(JSON.stringify(await state())); }
  // pictures: each post, a delivery bike, a cab, an officer close-up
  const shoot = async (name, fn) => {
    const ok = await page.evaluate(fn);
    if (!ok) { console.log('skip', name); return; }
    await sleep(1800); await page.screenshot({ path: `${shotDir}/${name}.png` });
  };
  const posts = info.posts.length;
  const order = info.posts.map((p, i) => [p.kind === 'naka' ? 0 : 1, i]).sort((a, b) => a[0] - b[0]).map((a) => a[1]);
  for (const i of order.slice(0, 4)) {
    await shoot(`post${i}`, new Function(`const g = window.__game, p = g.duties.posts[${i}], s = p.spots[0];
      const h = s.h + Math.PI; g.player.x = s.x + Math.cos(h) * -9 + Math.cos(h + 1.57) * 3; g.player.z = s.z + Math.sin(h) * -9 + Math.sin(h + 1.57) * 3;
      g.player.h = Math.atan2(s.z - g.player.z, s.x - g.player.x); g.camYaw = g.player.h; g.pvx = g.pvz = 0; return true;`));
  }
  await sleep(3000);
  for (const [name, test] of [['bike_delivery', "v.livery==='zomato'||v.livery==='swiggy'"], ['rapido', "v.livery==='rapido'"], ['cab', "v.livery==='ola'||v.livery==='uber'"], ['police_car', "v.type==='police'&&v.driver"]]) {
    await shoot(name, new Function(`const g = window.__game; const vs = g.traffic.vehicles.filter((v) => !v.dead && (${test}) && (v.realModel || v.type === 'bike'));
      if (!vs.length) return false; const v = vs[0]; v.ai && (v.ai.stop = true); v.vx = v.vz = 0;
      const a = v.h + 2.3; g.player.x = v.x + Math.cos(a) * 5; g.player.z = v.z + Math.sin(a) * 5; g.player.h = Math.atan2(v.z - g.player.z, v.x - g.player.x); g.camYaw = g.player.h; g.pvx = g.pvz = 0;
      setTimeout(() => { v.ai && (v.ai.stop = false); }, 4000); return true;`));
  }
  // officer close-up
  await shoot('officer', new Function(`const g = window.__game; const p = g.peds.find((q) => q.cop && !q.dead); if (!p) return false;
    p.task = { kind: 'stand', x: p.x, z: p.z, h: p.h, t: 30 }; const a = p.h + 0.55; g.player.x = p.x + Math.cos(a) * 3.4; g.player.z = p.z + Math.sin(a) * 3.4; g.player.h = Math.atan2(p.z - g.player.z, p.x - g.player.x) - 0.32; g.camYaw = g.player.h; g.pvx = g.pvz = 0; return true;`));
  await shoot('delivery_person', new Function(`const g = window.__game; const p = g.peds.find((q) => !q.dead && (q.human.dress==='zomato'||q.human.dress==='swiggy')); if (!p) return false;
    g.player.x = p.x + Math.cos(p.h) * 3.2; g.player.z = p.z + Math.sin(p.h) * 3.2; g.player.h = Math.atan2(p.z - g.player.z, p.x - g.player.x); g.camYaw = g.player.h; g.pvx = g.pvz = 0; return true;`));
  console.log('final', JSON.stringify(await state()));
  console.log('errors', errs.length, errs.slice(0, 8).join(' | '));
} finally { await browser.close(); server.close(); }
