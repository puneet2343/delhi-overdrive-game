// HUD check (hidden Chrome, real GPU): screenshots of the HUD on foot / in a car / paused / phone, plus element boxes
// so overlaps and clipped text show up as numbers. Usage: node tools/hud-probe.mjs <outDir> <shotDir> [filter]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', shotDir = 'hudshots', filter = ''] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.hdr': 'application/octet-stream', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4346);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// boxes of the HUD parts + any text that is cut by its box
const boxes = (page) => page.evaluate(() => {
  const ids = ['place', 'stars', 'copcall', 'speedo', 'minimap', 'bars', 'hint', 'banner', 'wpanel', 'guide', 'credit', 'tbtns', 'stick', 'mute'];
  const r = {};
  for (const id of ids) {
    const e = document.getElementById(id); if (!e) continue;
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) continue;
    const b = e.getBoundingClientRect(); if (!b.width) continue;
    r[id] = [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)];
  }
  const clipped = [];
  for (const e of document.querySelectorAll('.bar em, #place, #vehname, #wname, #hint, #banner')) {
    const cs = getComputedStyle(e); if (cs.display === 'none' || +cs.opacity === 0 || !e.textContent) continue;
    const b = e.getBoundingClientRect(), p = e.parentElement.getBoundingClientRect();
    if (e.scrollWidth > e.clientWidth + 1 || (e.matches('.bar em') && (b.bottom > p.bottom + 0.5 || b.top < p.top - 0.5)) || b.right > innerWidth || b.left < 0) clipped.push(`${e.id || e.className || e.tagName}: "${e.textContent.slice(0, 40)}" box ${Math.round(b.top)}-${Math.round(b.bottom)} in ${Math.round(p.top)}-${Math.round(p.bottom)}`);
  }
  const ov = [];
  const k = Object.keys(r);
  for (let i = 0; i < k.length; i++) for (let j = i + 1; j < k.length; j++) {
    const a = r[k[i]], b = r[k[j]];
    if (a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]) ov.push(`${k[i]}x${k[j]}`);
  }
  return { r, clipped, overlaps: ov, vehShown: [...document.querySelectorAll('#wname,#vehname,.bar.veh em')].filter((e) => e.offsetParent && /[A-Z]{3}/.test(e.textContent) && !/Fists|On foot/i.test(e.textContent)).map((e) => e.id || 'barveh') };
});
const run = async (name, vw, vh, touch) => {
  if (filter && !name.includes(filter)) return;
  const page = await browser.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: vw, height: vh, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1 });
  await page.goto('http://localhost:4346/', { waitUntil: 'load' }); await page.waitForSelector('#play', { timeout: 300000 });
  await sleep(1500);
  await page.screenshot({ path: `${shotDir}/${name}_0_menu.png` });
  const out = { name, menu: await boxes(page) };
  await page.click('#play'); await sleep(2500);
  await page.screenshot({ path: `${shotDir}/${name}_1_banner.png` });
  out.banner = await boxes(page);
  await sleep(3500);
  out.foot = await boxes(page);
  await page.screenshot({ path: `${shotDir}/${name}_2_foot.png` });
  // into the nearest car
  await page.evaluate(() => { const g = window.__game; g.player.x = g.start0.x; g.player.z = g.start0.z; });
  if (touch) await page.tap('[data-k=enter]'); else await page.keyboard.press('KeyE');
  for (let i = 0; i < 40; i++) { await sleep(250); if (await page.evaluate(() => !!window.__game.player.vehicle && !window.__game.boarding)) break; }
  await sleep(600);
  out.car = await boxes(page);
  await page.screenshot({ path: `${shotDir}/${name}_3_car.png` });
  if (!touch) {
    await page.keyboard.press('KeyM'); await sleep(300);
    out.mute = await boxes(page);
    await page.screenshot({ path: `${shotDir}/${name}_4_mute.png` });
    await page.keyboard.press('KeyM');
  }
  out.errors = errs;
  console.log(JSON.stringify(out));
  await page.close();
};
try {
  await run('pc1280', 1280, 720, false);
  await run('pc1024', 1024, 600, false);
  await run('phoneL', 844, 390, true);
  await run('phoneP', 390, 844, true);
} finally { await browser.close(); server.close(); }
