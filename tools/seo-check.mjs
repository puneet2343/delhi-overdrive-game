// SEO check of the built site (or the live one): titles, descriptions, canonicals, headings, structured data, links,
// sitemap and robots. Also takes desktop + phone pictures of the reading pages when a screenshot folder is given.
// Usage: node tools/seo-check.mjs out [shotDir]      or      node tools/seo-check.mjs https://delhioverdrive.vercel.app
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const [target = 'out', shotDir] = process.argv.slice(2);
const live = /^https?:/.test(target);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.txt': 'text/plain', '.xml': 'application/xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
let base = target.replace(/\/$/, ''), server;
if (!live) {
  const root = path.resolve(target);
  server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    // same as Vercel: /places serves places.html
    const f = [p, `${p}.html`, path.posix.join(p, 'index.html')].map((x) => path.join(root, x))
      .find((x) => x.startsWith(root) && fs.existsSync(x) && fs.statSync(x).isFile());
    if (!f) { res.writeHead(404).end('nf'); return; }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
}

let bad = 0;
const ok = (name, pass, info = '') => { if (!pass) bad++; console.log(`${pass ? 'PASS' : 'FAIL'} ${name} ${info}`); };
const get = async (p) => { const r = await fetch(base + p); return { status: r.status, text: await r.text() }; };

const robots = await get('/robots.txt');
ok('robots.txt', robots.status === 200 && /Sitemap: https/.test(robots.text) && !/Disallow: \/\s*$/m.test(robots.text));
const sm = await get('/sitemap.xml');
const urls = [...sm.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
ok('sitemap.xml', sm.status === 200 && urls.length >= 6, `${urls.length} pages`);
for (const m of sm.text.matchAll(/<image:loc>([^<]+)<\/image:loc>/g)) { const r = await get(new URL(m[1]).pathname); if (r.status !== 200) ok(`sitemap image ${m[1]}`, false, r.status); }
const man = await get('/manifest.webmanifest');
ok('manifest', man.status === 200);
for (const i of JSON.parse(man.text).icons) ok(`icon ${i.src}`, (await get(i.src)).status === 200);

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const browser = await puppeteer.launch({ executablePath: exe, headless: true, args: ['--mute-audio'] });
try {
  const seen = new Set(), links = new Set();
  for (const u of urls) {
    const p = new URL(u).pathname;
    const page = await browser.newPage();
    await page.setJavaScriptEnabled(false);   // what a crawler sees before running any script
    const res = await page.goto(base + p, { waitUntil: 'load' });
    const d = await page.evaluate(() => {
      const q = (s, a = 'content') => document.querySelector(s)?.getAttribute(a) ?? '';
      return { title: document.title, desc: q('meta[name=description]'), canon: q('link[rel=canonical]', 'href'), og: q('meta[property="og:image"]'), robots: q('meta[name=robots]'),
        h1: [...document.querySelectorAll('h1')].map((h) => h.textContent), noAlt: [...document.images].filter((i) => !i.alt).length,
        ld: [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent),
        links: [...document.querySelectorAll('a[href^="/"]')].map((a) => a.getAttribute('href')), words: document.body.innerText.split(/\s+/).length,
        wide: document.documentElement.scrollWidth > innerWidth };
    });
    ok(`${p} status`, res.status() === 200);
    ok(`${p} title`, d.title.length >= 25 && d.title.length <= 65 && !seen.has(d.title), `${d.title.length} "${d.title}"`); seen.add(d.title);
    ok(`${p} description`, d.desc.length >= 90 && d.desc.length <= 165 && !seen.has(d.desc), d.desc.length); seen.add(d.desc);
    ok(`${p} canonical`, d.canon.replace(/\/$/, '') === u.replace(/\/$/, ''), d.canon);
    ok(`${p} one h1`, d.h1.length === 1, JSON.stringify(d.h1));
    ok(`${p} indexable`, !/noindex/.test(d.robots), d.robots);
    ok(`${p} og:image`, (await get(new URL(d.og).pathname)).status === 200);
    ok(`${p} picture alts`, d.noAlt === 0);
    let ld = false; try { ld = d.ld.length > 0 && d.ld.every((x) => JSON.parse(x)['@graph'].length); } catch { /* reported below */ }
    ok(`${p} structured data`, ld);
    d.links.forEach((l) => links.add(l));
    console.log(`     ${d.words} words without JavaScript`);
    if (p !== '/') for (const [n, w, h] of [['pc', 1280, 800], ['phone', 390, 844]]) {
      await page.setViewport({ width: w, height: h });
      ok(`${p} fits ${n}`, !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
      if (shotDir) { fs.mkdirSync(shotDir, { recursive: true }); await page.screenshot({ path: path.join(shotDir, `${p.slice(1)}_${n}.png`), fullPage: true }); }
    }
    await page.close();
  }
  for (const u of urls) { const p = new URL(u).pathname; ok(`${p} is linked`, links.has(p)); }
  for (const l of links) { const r = await get(l); if (r.status !== 200) ok(`link ${l}`, false, r.status); }
} finally { await browser.close(); server?.close(); }
console.log(bad ? `\n${bad} FAILED` : '\nALL PASS');
process.exit(bad ? 1 : 0);
