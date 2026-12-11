// Startup / front-end flow test: loading -> intro -> graphics setup -> menu -> play -> pause -> save & quit -> continue,
// settings persistence, developer card, Support Us QR (decoded from the screenshot), error screens, phone layout.
// Usage: node tools/startup-test.mjs <outDir> <shotDir> [--swiftshader]
// Serves on port 4381 (never 3000-3010). Prints a JSON report; exit code 1 if any check failed.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const args = process.argv.slice(2);
const [outDir = 'out', shotDir = 'shots'] = args.filter((a) => !a.startsWith('--'));
const soft = args.includes('--swiftshader');
const only = (args.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
fs.mkdirSync(shotDir, { recursive: true });
const PORT = 4381;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.txt': 'text/plain', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.ico': 'image/x-icon' };
const root = path.resolve(outDir);
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(path.join(root, p));
  if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.stat(f, (e, st) => {
    if (e || !st.isFile()) { res.writeHead(404).end('nf'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'content-length': st.size });
    fs.createReadStream(f).pipe(res);
  });
}).listen(PORT);

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const gpuArgs = soft ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { checks: [], times: {} };
const ok = (name, pass, info) => { report.checks.push({ name, pass: !!pass, ...(info !== undefined ? { info } : {}) }); console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info !== undefined ? ' ' + JSON.stringify(info) : ''}`); };
const want = (n) => !only.length || only.includes(n);

async function open(browser, url, vp = { width: 1600, height: 900 }) {
  const page = await browser.newPage();
  const log = [];
  page.on('console', (m) => { if (m.type() === 'error') log.push(m.text()); });
  page.on('pageerror', (e) => log.push('pageerror: ' + e.message));
  page.on('response', (r) => { if (r.status() >= 400) log.push(`${r.status()} ${r.url()}`); });
  page.__log = log;
  await page.setViewport(vp);
  await page.goto(`http://localhost:${PORT}${url}`, { waitUntil: 'load' });
  return page;
}
const shot = (page, n) => page.screenshot({ path: path.join(shotDir, n + '.png') });
const has = (page, sel) => page.$(sel).then((h) => !!h);
async function waitFor(page, fn, timeout = 240000, arg) {
  try { await page.waitForFunction(fn, { timeout, polling: 250 }, arg); return true; } catch { return false; }
}

const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: [...gpuArgs, '--mute-audio', '--autoplay-policy=no-user-gesture-required', '--window-size=1600,900'] });
try {
  /* ---- 1. automation path (peer tools): straight to the menu, #play works */
  if (want('auto')) {
    const ctx = await browser.createBrowserContext();
    const page = await open(ctx, '/');
    const t0 = Date.now();
    const got = await waitFor(page, () => !!document.querySelector('#play'));
    report.times.autoMenu = (Date.now() - t0) / 1000;
    ok('auto: #play appears without intro/setup', got && !(await has(page, '#intro')) && !(await has(page, '.setup')), report.times.autoMenu);
    await sleep(1500); await shot(page, 'a1_menu');
    await page.click('#play');
    await sleep(1500);
    ok('auto: playing after #play', await page.evaluate(() => document.body.classList.contains('playing') && !document.getElementById('hud').classList.contains('hidden')));
    await page.keyboard.press('Escape'); await sleep(600);
    ok('auto: Esc opens the pause menu', await has(page, '#pausemenu #resume'));
    await shot(page, 'a2_pause');
    await page.click('#resume'); await sleep(500);
    ok('auto: resume', await page.evaluate(() => document.body.classList.contains('playing') && !document.querySelector('#pausemenu')));
    ok('auto: no page errors', page.__log.length === 0, page.__log.slice(0, 5));
    await ctx.close();
  }

  /* ---- 2. full first-run flow */
  if (want('full')) {
    const ctx = await browser.createBrowserContext();
    const page = await open(ctx, '/?flow=full');
    const t0 = Date.now();
    await sleep(2500);
    ok('full: loading screen with progress', await has(page, '#loadscreen .ls-bar'));
    const pct = [];
    for (let i = 0; i < 400 && !(await has(page, '#intro')); i++) {
      const v = await page.evaluate(() => Number(document.querySelector('.ls-num b')?.textContent ?? -1));
      if (pct[pct.length - 1] !== v) pct.push(v);
      if (i === 6) await shot(page, 'f1_loading');
      await sleep(500);
    }
    report.times.load = (Date.now() - t0) / 1000;
    ok('full: progress only goes up', pct.every((v, i) => i === 0 || v >= pct[i - 1]), pct.slice(0, 30));
    ok('full: intro starts', await has(page, '#intro'), report.times.load);
    await sleep(1200); await shot(page, 'f2_intro_start');
    const card = await waitFor(page, () => document.querySelector('.namecard.show'), 9000);
    await sleep(900); await shot(page, 'f3_intro_card');
    ok('full: name card shows', card && (await page.evaluate(() => document.querySelector('.nc-name')?.textContent)) === 'PUNEET SUPERSTAR');
    const ended = await waitFor(page, () => !document.querySelector('#intro'), 12000);
    ok('full: intro ends by itself', ended);
    ok('full: graphics setup after intro', await waitFor(page, () => !!document.querySelector('.setup'), 5000));
    await sleep(800); await shot(page, 'f4_setup_running');
    const t1 = Date.now();
    const benched = await waitFor(page, () => !!document.querySelector('.bench'), 180000);
    report.times.benchmark = (Date.now() - t1) / 1000;
    const bench = await page.evaluate(() => [...document.querySelectorAll('.bn-row')].map((r) => r.textContent));
    ok('full: benchmark finishes', benched, { s: report.times.benchmark, rows: bench });
    await shot(page, 'f5_setup_done');
    await page.click('.st-actions .btn.primary'); await sleep(1200);
    ok('full: menu after setup', await has(page, '#mainmenu'));
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('delhi-overdrive.prefs.v1') || '{}'));
    const gfx = await page.evaluate(() => JSON.parse(localStorage.getItem('delhi-overdrive.graphics.v2') || '{}'));
    ok('full: setup + intro remembered, graphics saved', prefs.setupDone && prefs.introSeen && !!gfx.preset, { preset: gfx.preset });
    await sleep(2500); await shot(page, 'f6_menu');
    ok('full: no Continue before any save', !(await page.evaluate(() => [...document.querySelectorAll('.mm-item span')].some((s) => s.textContent === 'Continue'))));

    // developer card: hover, link, outside click
    const dev = await page.$$('.dev-wrap .mm-item');
    await dev[0].hover(); await sleep(450);
    const href = await page.evaluate(() => document.querySelector('#devcard a')?.href);
    ok('dev card: opens on hover with the portfolio link', (await has(page, '#devcard.show')) && href === 'https://portfolio-gilt-six-32.vercel.app/', href);
    await shot(page, 'f7_devcard');
    await page.mouse.move(1400, 300); await sleep(500);
    ok('dev card: closes when the pointer leaves', !(await has(page, '#devcard.show')));
    await dev[0].click(); await sleep(300);
    ok('dev card: opens on click', await has(page, '#devcard.show'));
    await page.mouse.click(1400, 300); await sleep(300);
    ok('dev card: closes on outside click', !(await has(page, '#devcard.show')));

    // support us
    await page.evaluate(() => [...document.querySelectorAll('.mm-item')].find((b) => b.textContent.includes('Support'))?.click());
    await sleep(900);
    ok('support: panel opens', await has(page, '.support .sp-tile img'));
    await shot(page, 'f8_support');
    const qr = await page.$('.sp-tile');
    await qr.screenshot({ path: path.join(shotDir, 'f8_support_qr.png') });
    try {
      // jsqr + pngjs: from node_modules, or from the folder in QR_MODULES (not project dependencies)
      const { createRequire } = await import('node:module');
      const req = createRequire(process.env.QR_MODULES ? path.join(process.env.QR_MODULES, 'x.js') : import.meta.url);
      const { PNG } = req('pngjs'); const jsQR = req('jsqr');
      const png = PNG.sync.read(fs.readFileSync(path.join(shotDir, 'f8_support_qr.png')));
      const code = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
      ok('support: QR on screen scans to the UPI link', code?.data === 'upi://pay?pa=8527989270-2%40axl&cu=INR', code?.data);
    } catch (e) { ok('support: QR decode (needs jsqr + pngjs)', false, String(e)); }
    ok('support: UPI ID shown', (await page.evaluate(() => document.querySelector('.sp-id code')?.textContent)) === '8527989270-2@axl');
    await page.keyboard.press('Escape'); await sleep(500);
    ok('support: Esc goes back to the menu', !(await has(page, '.support')) && (await has(page, '#mainmenu:not(.away)')));

    // settings: pick Low, check it is live and saved
    await page.evaluate(() => [...document.querySelectorAll('.mm-item')].find((b) => b.textContent.includes('Graphics'))?.click());
    await sleep(800); await shot(page, 'f9_settings');
    await page.evaluate(() => [...document.querySelectorAll('.settings .chip')].find((b) => b.textContent.startsWith('Low'))?.click());
    await sleep(1500);
    const live = await page.evaluate(() => ({ preset: window.__game?.gfx?.preset, saved: JSON.parse(localStorage.getItem('delhi-overdrive.graphics.v2') || '{}').preset, pr: window.__game?.renderer?.getPixelRatio?.() }));
    ok('settings: Low applies live and is saved', live.preset === 'low' && live.saved === 'low', live);
    await page.evaluate(() => [...document.querySelectorAll('.settings .tab')].find((b) => b.textContent.includes('System'))?.click());
    await sleep(500); await shot(page, 'f10_settings_system');
    await page.keyboard.press('Escape'); await sleep(500);

    // play, pause, save & quit -> Continue appears
    await page.click('#play'); await sleep(2500);
    await page.keyboard.down('w'); await sleep(1500); await page.keyboard.up('w');
    await shot(page, 'f11_playing');
    await page.keyboard.press('Escape'); await sleep(700);
    await shot(page, 'f12_pause');
    await page.evaluate(() => [...document.querySelectorAll('#pausemenu .mm-item')].find((b) => b.textContent.includes('Quit'))?.click());
    await sleep(1500);
    const cont = await page.evaluate(() => [...document.querySelectorAll('.mm-item')].find((b) => b.textContent.startsWith('Continue'))?.textContent);
    ok('save: Continue appears after Save & Quit', !!cont, cont);
    const savedPos = await page.evaluate(() => JSON.parse(localStorage.getItem('delhi-overdrive.save.v1') || 'null'));
    await shot(page, 'f13_menu_continue');
    report.times.fullFlow = (Date.now() - t0) / 1000;
    ok('full: no page errors', page.__log.length === 0, page.__log.slice(0, 5));

    // second start in the same profile: no intro, no setup, Low kept, Continue restores the position
    await page.goto(`http://localhost:${PORT}/?flow=full`, { waitUntil: 'load' });
    const back = await waitFor(page, () => !!document.querySelector('#mainmenu') || !!document.querySelector('#intro') || !!document.querySelector('.setup'), 240000);
    ok('reload: straight to the menu (no intro, no setup)', back && (await has(page, '#mainmenu')));
    ok('reload: graphics choice kept', (await page.evaluate(() => window.__game?.gfx?.preset)) === 'low');
    await page.evaluate(() => [...document.querySelectorAll('.mm-item')].find((b) => b.textContent.startsWith('Continue'))?.click());
    await sleep(2500);
    const pos = await page.evaluate(() => ({ x: window.__game.player.x, z: window.__game.player.z }));
    ok('continue: position restored', savedPos && Math.hypot(pos.x - savedPos.x, pos.z - savedPos.z) < 3, { pos, saved: savedPos && { x: savedPos.x, z: savedPos.z } });
    await shot(page, 'f14_continued');
    await ctx.close();
  }

  /* ---- 3. graphics problems */
  if (want('errors')) {
    for (const [q, name] of [['gfxfail', 'fatal'], ['gpusw', 'software']]) {
      const ctx = await browser.createBrowserContext();
      const page = await open(ctx, `/?flow=full&${q}`);
      const shown = await waitFor(page, () => !!document.querySelector('.gpunotice'), 30000);
      const h = await page.evaluate(() => document.querySelector('.gpunotice h2')?.textContent);
      ok(`${name}: help screen with steps`, shown && (await has(page, '.gn-steps li')), h);
      await shot(page, `e_${name}`);
      const cont = await page.evaluate(() => [...document.querySelectorAll('.gpunotice .btn')].map((b) => b.textContent));
      if (name === 'fatal') ok('fatal: no fake Continue button', !cont.some((t) => t.startsWith('Continue')), cont);
      else {
        ok('software: offers Continue with Low', cont.some((t) => t.startsWith('Continue')), cont);
        await page.evaluate(() => [...document.querySelectorAll('.gpunotice .btn')].find((b) => b.textContent.startsWith('Continue'))?.click());
        ok('software: Continue starts loading', await waitFor(page, () => !!document.querySelector('#loadscreen'), 5000));
      }
      await ctx.close();
    }
    const ctx = await browser.createBrowserContext();
    const page = await open(ctx, '/?nowebgpu');
    await waitFor(page, () => !!document.querySelector('#play'));
    ok('nowebgpu: game still starts', await has(page, '#play'));
    await ctx.close();
  }

  /* ---- 4. phone layout (touch, portrait + landscape) */
  if (want('phone')) {
    const ctx = await browser.createBrowserContext();
    for (const [w, h, n] of [[390, 844, 'portrait'], [844, 390, 'landscape']]) {
      const page = await open(ctx, '/', { width: w, height: h, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      await waitFor(page, () => !!document.querySelector('#play'));
      await sleep(1500); await shot(page, `p_${n}_menu`);
      await page.evaluate(() => [...document.querySelectorAll('.mm-item')].find((b) => b.textContent.includes('Support'))?.click());
      await sleep(900); await shot(page, `p_${n}_support`);
      ok(`phone ${n}: support shows QR + UPI app button`, (await has(page, '.sp-tile img')) && (await has(page, '.sp-app')));
      const fits = await page.evaluate(() => { const r = document.querySelector('.sp-tile').getBoundingClientRect(); return r.width >= 200 && r.left >= 0 && r.right <= innerWidth; });
      ok(`phone ${n}: QR large enough and on screen`, fits);
      await page.close();
    }
    await ctx.close();
  }
} catch (e) {
  ok('test run crashed', false, String(e?.stack || e));
} finally {
  await browser.close();
  server.close();
}
const failed = report.checks.filter((c) => !c.pass);
report.summary = `${report.checks.length - failed.length}/${report.checks.length} passed`;
fs.writeFileSync(path.join(shotDir, 'report.json'), JSON.stringify(report, null, 2));
console.log(report.summary, JSON.stringify(report.times));
process.exit(failed.length ? 1 : 0);
