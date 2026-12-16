// Player stats + admin page, end to end in a hidden browser: consent card -> play -> stats stored -> admin login -> player page.
// Needs a server build (DO_SERVER=1 npx next build) and MONGODB_URI, ADMIN_USER, ADMIN_PASS_HASH, ADMIN_SECRET in the
// environment, plus ADMIN_TEST_PASS. Uses its own database (STATS_DB=delhi_overdrive_test), emptied first.
// Usage: node tools/admin-test.mjs <shotDir>
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { MongoClient } from 'mongodb';
import puppeteer from 'puppeteer-core';

const shots = process.argv[2] || 'shots-admin', PORT = 4391, B = `http://localhost:${PORT}`, DB = 'delhi_overdrive_test';
fs.mkdirSync(shots, { recursive: true });
let bad = 0;
const ok = (name, pass, info) => { if (!pass) bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${info !== undefined ? ' ' + JSON.stringify(info) : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mongo = await new MongoClient(process.env.MONGODB_URI).connect();
const db = mongo.db(DB);
const empty = async () => { for (const c of await db.listCollections().toArray()) await db.collection(c.name).deleteMany({}); };
await empty();
const srv = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(PORT)], { env: { ...process.env, DO_SERVER: '1', STATS_DB: DB }, windowsHide: true });
let log = ''; srv.stdout.on('data', (d) => { log += d; }); srv.stderr.on('data', (d) => { log += d; });
for (let i = 0; i < 60; i++) { try { await fetch(`${B}/admin`); break; } catch { await sleep(500); } }

const post = (url, body, headers = {}) => fetch(B + url, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'sec-fetch-site': 'same-origin', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0 Safari/537.36', ...headers } });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', '--window-size=1600,900'] });
try {
  /* ---- closed doors */
  for (const p of ['overview', 'ips', 'players', 'players/11111111-1111-4111-8111-111111111111', 'export']) ok(`no login: ${p} is 401`, (await fetch(`${B}/api/admin/${p}`)).status === 401);
  ok('forged cookie is 401', (await fetch(`${B}/api/admin/overview`, { headers: { cookie: `do_admin=${Date.now() + 1e9}.${'a'.repeat(64)}` } })).status === 401);
  ok('wrong password is 401', (await post('/api/admin/login', { user: 'puneet', pass: 'wrong' })).status === 401);
  ok('bad stats are refused', (await post('/api/t', '{bad')).status === 400 && (await post('/api/t', { pid: { $ne: 1 }, sid: 'x' })).status === 400);
  ok('other sites are refused', (await post('/api/t', { anon: 'open' }, { 'sec-fetch-site': 'cross-site' })).status === 403);

  ok('scripts are refused', (await fetch(`${B}/api/t`, { method: 'POST', body: '{"anon":"open"}' })).status === 403 && (await post('/api/t', { anon: 'open' }, { 'user-agent': 'curl/8' })).status === 403);

  /* ---- a player */
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), errors = [], sent = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (r.url().endsWith('/api/t')) sent.push(r.postData() ?? ''); });
  await page.setViewport({ width: 1600, height: 900 });
  await page.goto(`${B}/?track=1`);
  await page.waitForSelector('#playercard', { timeout: 240000 });
  await sleep(1500); await page.screenshot({ path: path.join(shots, '1-card.png') });
  ok('before agreeing: only an anonymous count is sent', [...sent].sort().join() === '{"anon":"open"},{"hit":true}', sent);
  ok('before agreeing: no player stored', (await db.collection('players').countDocuments()) === 0);
  ok('the button says Let’s start', (await page.$eval('#playercard button[type=submit]', (e) => e.textContent)) === 'Let’s start');
  const policy = await page.$eval('#playercard .pc-legal a', (e) => e.getAttribute('href'));
  ok('the card links to the privacy policy, which names the IP address', policy === '/privacy' && /saves your IP address, city, device/.test(await (await fetch(B + policy)).text()));
  const playing = () => page.evaluate(() => document.body.classList.contains('ingame'));
  ok('the card has no way around it', (await page.$$('#playercard button')).length === 1 && await page.$eval('#mainmenu', (e) => e.classList.contains('away')));
  await page.evaluate(() => document.getElementById('play').click()); await page.keyboard.press('Space'); await page.keyboard.press('Escape'); await sleep(800);
  ok('no Yes, no game', !(await playing()) && !!(await page.$('#playercard')) && (await db.collection('players').countDocuments()) === 0);
  await page.type('#pc-name', 'टेस्ट Raj');
  await page.click('#playercard button[type=submit]');
  await sleep(1500);
  ok('card closes after the answer', !(await page.$('#playercard')));
  await page.click('#play'); await sleep(3000);
  await page.keyboard.down('w'); await sleep(6000); await page.keyboard.up('w');
  // a car, a crime, an arrest, a death: through the game's own code
  const car = await page.evaluate(() => { const g = window.__game; const v = g.traffic.vehicles.find((x) => x.type === 'car' && !x.dead && !x.driver) ?? g.traffic.vehicles.find((x) => x.type === 'car'); g.enterVehicle(v); return v.name; });
  await sleep(1500); await page.keyboard.down('w'); await sleep(4000); await page.keyboard.up('w');
  await page.evaluate(() => { const g = window.__game; g.onKill('ped', g.player.x, g.player.z); g.updateCops = () => 'busted'; });
  await sleep(600);
  await page.evaluate(() => { const g = window.__game; delete g.updateCops; });
  await sleep(4500);
  await page.evaluate(() => { const g = window.__game; g.hurtPlayer(9999, g.player.x + 5, g.player.z, 1); });
  await sleep(800);
  await page.evaluate(() => { setTimeout(() => { throw new Error('test error <b>x</b>'); }, 0); });
  await sleep(500);
  await page.goto('about:blank'); await sleep(2000);   // leaving the page sends the last totals
  const pl = await db.collection('players').findOne(), se = await db.collection('sessions').findOne();
  ok('player stored', pl?.name === 'टेस्ट Raj' && pl.num === 1001 && pl.visits === 1, { name: pl?.name, num: pl?.num, play: pl?.play, n: pl?.n, gpu: pl?.device?.gpu, ip: pl?.ip });
  ok('visit stored', se && se.play >= 4 && se.dist > 3 && Object.keys(se.places).length > 0 && se.load > 0 && se.gfx, { play: se?.play, dist: se?.dist, places: se?.places, load: se?.load, gfx: se?.gfx, fps: se?.fps, ev: se?.ev?.map((e) => `${e.k}:${e.d}`) });
  ok('vehicle, kill, crime, arrest and death are recorded', se?.veh[car] >= 3 && se.top > 5 && se.n.kill_ped === 1 && se.n.crime >= 1 && se.n.arrest === 1 && se.n.death === 1, { car, veh: se?.veh, top: se?.top, n: se?.n });
  ok('totals agree with the visit', pl?.play === se?.play && pl?.n?.error === 1 && pl?.n?.game === 1);
  ok('only the planted error happened', errors.length === 1, errors);

  await page.goto(`${B}/?track=1`);
  await page.waitForSelector('#play', { timeout: 240000 }); await sleep(2500);
  ok('second visit: not asked again', !(await page.$('#playercard')));
  ok('second visit counted on the same player', (await db.collection('players').countDocuments()) === 1 && (await db.collection('players').findOne()).visits === 2);

  await page.reload(); await page.waitForSelector('#play', { timeout: 240000 }); await sleep(2500);
  ok('a refresh is the same visit, not a duplicate', (await db.collection('players').findOne()).visits === 2 && (await db.collection('sessions').countDocuments()) === 2 && (await db.collection('players').findOne()).play === pl.play);

  /* ---- more players, so the admin has something to show */
  const uas = ['Mozilla/5.0 (Linux; Android 15; SM-A556E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36', 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'];
  const cities = [['New Delhi', 'IN'], ['Mumbai', 'IN'], ['S%C3%A3o Paulo', 'BR'], ['Lucknow', 'IN']];
  for (let i = 0; i < 60; i++) {
    const [city, country] = cities[i % 4], pid = crypto.randomUUID(), sid = crypto.randomUUID(), h = { 'user-agent': uas[i % 3], 'x-real-ip': `203.0.113.${i + 1}`, 'x-vercel-ip-city': city, 'x-vercel-ip-country': country };
    const body = (play) => ({ pid, sid, name: i % 3 ? '' : `=Player<${i}>`, dev: { gpu: 'Adreno', cores: 8, screen: '412x915', dpr: 2.6, lang: 'hi-IN' }, s: { play, dist: play * 9, top: 120, fps: 41, fpsMin: 22, gfx: 'low', n: { arrest: i % 5, death: i % 3 }, veh: { 'Auto Rickshaw': play / 2, Fortuner: 10 + i }, places: { 'Connaught Place': play, 'a.b$c': 4 } }, ev: [{ ago: 1000, k: 'arrest', d: '' }] });
    await post('/api/t', body(100 + i), h); await post('/api/t', body(300 + i * 20), h);
  }
  const one = await db.collection('players').findOne({ ip: '203.0.113.2' });
  ok('repeat posts do not double the totals', one.play === 320 && one.visits === 1 && one.n.arrest === 1, { play: one.play });
  const past = await db.collection('sessions').find({ ip: /^203/ }).toArray();
  for (const [i, s] of past.entries()) await db.collection('sessions').updateOne({ _id: s._id }, { $set: { start: new Date(Date.now() - ((i * i) % 29) * 86400e3) } });
  // the limit counts per clock minute: start early in one and post in parallel, so the burst stays inside it
  if (Date.now() % 60000 > 40000) await sleep(60100 - Date.now() % 60000);
  const burst = await Promise.all(Array.from({ length: 130 }, () => post('/api/t', { anon: 'open' }, { 'x-real-ip': '198.51.100.9' }).then((r) => r.status)));
  ok('flooding is stopped (429)', burst.filter((s) => s === 429).length === 10, burst.filter((s) => s === 429).length);

  /* ---- the same player with a new browser id (storage cleared): same IP + same device = the same player */
  const P = db.collection('players'), ip = '192.0.2.7', dev = { gpu: 'Mali', cores: 8, screen: '412x915', tz: 'Asia/Kolkata', model: 'SM-A556E' };
  const visit = (pid, over = {}, name = '', from = ip) => post('/api/t', { pid, sid: crypto.randomUUID(), name, dev: { ...dev, ...over }, s: { play: 50, n: {} }, ev: [] }, { 'user-agent': uas[0], 'x-real-ip': from });
  const away = () => P.updateMany({ ip }, { $set: { last: new Date(Date.now() - 120e3) } }), many = () => P.countDocuments({ ip });
  const [p1, p2, p3, p4, p5, p6] = Array.from({ length: 6 }, () => crypto.randomUUID());
  await visit(p1); const first = await P.findOne({ _id: p1 });
  ok('no name: still gets a number', first?.num > 1000 && first.name === '', first?.num);
  await visit(p2); ok('someone else playing at the same moment is a new player', (await many()) === 2);
  await P.deleteOne({ _id: p2 }); await away();
  await visit(p3, { screen: '915x412' }); let back = await P.findOne({ _id: p1 });
  ok('back with a new id: same player, totals go on', (await many()) === 1 && back.num === first.num && back.visits === 2 && back.play === 100, { num: back.num, visits: back.visits, play: back.play });
  await visit(p3); ok('and stays the same player', (await many()) === 1 && (await P.findOne({ _id: p1 })).visits === 3);
  await away(); await visit(p4, { model: 'Pixel 9', gpu: 'Adreno' }); ok('same IP, other device: a new player', (await many()) === 2);
  await visit(p5, {}, '', '192.0.2.8'); ok('same device, other IP: a new player', (await P.countDocuments({ ip: '192.0.2.8' })) === 1);
  await visit(p3, {}, 'Amit'); await away(); await visit(p6, {}, 'Neha'); ok('same phone, other name: a new player', (await many()) === 3);
  await post('/api/t', { forget: true, pid: p3 }, { 'x-real-ip': ip });
  ok('delete works from the newer id too', !(await P.findOne({ _id: p1 })) && (await db.collection('sessions').countDocuments({ pid: p1 })) === 0);

  /* ---- website visitors: exact number of different IPs, and visits of each */
  const H = db.collection('hits'); await H.deleteMany({});
  for (const [from, times] of [['203.0.113.1', 3], ['203.0.113.2', 1], ['198.51.100.50', 2]]) for (let i = 0; i < times; i++) await post('/api/t', { hit: true }, { 'x-real-ip': from });
  await H.insertOne({ ...(await H.findOne({ n: 3 })), _id: 'other-day', day: '2026-12-01', n: 4 });
  const kept = JSON.stringify(await H.find().toArray());
  ok('visits are kept without the IP', !/203\.0|198\.51/.test(kept) && (await H.countDocuments()) === 4);
  const site = await browser.newPage(); await site.goto(`${B}/delhi-game?track=1`); await sleep(1200); await site.reload(); await sleep(1200);
  ok('an SEO page counts one visit, a reload does not', (await H.countDocuments({ n: 1 })) === 2 && (await H.countDocuments()) === 5); await site.close();
  await P.deleteMany({ ip: /^192/ }); await db.collection('sessions').deleteMany({ ip: /^192/ });

  /* ---- the admin */
  const a = await (await browser.createBrowserContext()).newPage(); const aerr = [];
  a.on('pageerror', (e) => aerr.push(e.message));
  await a.setViewport({ width: 1440, height: 900 });
  await a.goto(`${B}/admin`); await a.waitForSelector('.a-login'); await a.screenshot({ path: path.join(shots, '2-login.png') });
  await a.type('[name=user]', 'puneet'); await a.type('[name=pass]', 'nope'); await a.keyboard.press('Enter');
  await a.waitForSelector('.a-err'); ok('wrong password message', (await a.$eval('.a-err', (e) => e.textContent)).startsWith('Wrong'));
  await a.$eval('[name=pass]', (e) => { e.value = ''; }); await a.type('[name=pass]', process.env.ADMIN_TEST_PASS); await a.keyboard.press('Enter');
  await a.waitForSelector('.a-rows tbody tr'); await sleep(500);
  ok('login works and lists 50 of 61', (await a.$$('.a-rows tbody tr')).length === 50, await a.$eval('.a-bar-top h2', (e) => e.textContent));
  const ov = await a.evaluate(() => fetch('/api/admin/overview').then((r) => r.json())), il = await a.evaluate(() => fetch('/api/admin/ips').then((r) => r.json()));
  ok('unique IPs and visits are exact', ov.siteIps === 4 && ov.siteVisits === 11 && ov.siteIpsToday === 4 && ov.siteVisitsToday === 7, { ips: ov.siteIps, visits: ov.siteVisits, today: [ov.siteIpsToday, ov.siteVisitsToday] });
  const of = (ip) => il.rows.find((r) => r._id === ip);
  ok('each IP has its own count, once', of('203.0.113.1')?.visits === 7 && of('203.0.113.2')?.visits === 1 && new Set(il.rows.map((r) => r._id)).size === il.rows.length && il.total === 61, { total: il.total });
  ok('no Yes: counted, IP not shown', il.hidden.ips === 1 && il.hidden.visits === 2 && !JSON.stringify(il).includes('198.51.100.50'), il.hidden);
  await (await a.$$('.a-col'))[20].hover(); await a.screenshot({ path: path.join(shots, '3-home.png') });
  const full = await a.$eval('.adm', (e) => e.scrollHeight);
  await a.setViewport({ width: 1440, height: full }); await sleep(300); await a.screenshot({ path: path.join(shots, '4-home-full.png') });
  await a.setViewport({ width: 1440, height: 900 });
  await a.type('[type=search]', 'raj'); await sleep(1200);
  ok('search finds the player', (await a.$$('.a-rows tbody tr')).length === 1);
  await a.click('.a-rows .a-link'); await a.waitForSelector('.a-name'); await a.click('.a-visit:last-of-type summary'); await sleep(300);
  const h2 = await a.$eval('.adm', (e) => e.scrollHeight);
  await a.setViewport({ width: 1440, height: h2 }); await sleep(300); await a.screenshot({ path: path.join(shots, '5-player.png') });
  const csv = await a.evaluate(() => fetch('/api/admin/export').then((r) => r.text()));
  ok('CSV has every player, formulas defused', csv.trim().split('\r\n').length === 62 && csv.includes(`"'=Player<0>"`));
  await a.evaluate(() => [...document.querySelectorAll('.a-danger button')][0].click()); await sleep(200);
  await a.click('.a-btn.bad'); await a.waitForSelector('.a-name', { hidden: true }); await sleep(500);
  ok('delete removes the player and the visits', (await db.collection('players').countDocuments({ name: /Raj/ })) === 0 && (await db.collection('sessions').countDocuments({ pid: pl._id })) === 0);
  await a.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true }); await sleep(400); await a.screenshot({ path: path.join(shots, '6-phone.png') });
  ok('phone: the page does not scroll sideways', await a.$eval('.adm', (e) => e.scrollWidth <= e.clientWidth));
  await a.evaluate(() => [...document.querySelectorAll('.a-actions button')].pop().click()); await a.waitForSelector('.a-login');
  ok('log out', (await a.evaluate(() => fetch('/api/admin/overview').then((r) => r.status))) === 401);
  ok('admin: no page errors', aerr.length === 0, aerr);

  /* ---- taking it back */
  await page.reload(); await page.waitForSelector('#playerbtn', { timeout: 240000 }); await sleep(2500);
  ok('player is back after playing again', (await db.collection('players').countDocuments({ name: /Raj/ })) === 1);
  await page.click('#playerbtn'); await page.waitForSelector('#playercard'); await sleep(700); await page.screenshot({ path: path.join(shots, '7-card-again.png') });
  await page.evaluate(() => document.querySelectorAll('#playercard .btn')[1].click()); await sleep(2000);
  ok('stop and delete: gone', (await db.collection('players').countDocuments({ name: /Raj/ })) === 0);
  const m = await ctx.newPage(); await m.setViewport({ width: 844, height: 390, isMobile: true, hasTouch: true });
  ok('stop and delete: the game asks again before playing', await page.$eval('#playercard', (e) => e.classList.contains('must')));
  await m.goto(`${B}/?track=1`); await m.waitForSelector('#playercard', { timeout: 240000 }); await sleep(1500);
  ok('phone: Yes button is on the screen', await m.$eval('#playercard button[type=submit]', (e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
  await m.screenshot({ path: path.join(shots, '8-card-phone.png') });
} catch (e) { bad++; console.error(e); }
await browser.close();
if (!process.argv.includes('--keep')) await empty();   // the made-up players go away again
await mongo.close();
try { execFileSync('taskkill', ['/pid', String(srv.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { srv.kill(); }
if (/error/i.test(log)) console.log('server log:', log.slice(-1500));
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
process.exit(bad ? 1 : 0);
