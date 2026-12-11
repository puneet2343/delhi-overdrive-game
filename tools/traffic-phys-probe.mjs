// AI traffic on real physics: watch the cars near the camera for a while and report how they drive.
// Lane error (distance from the lane line), stuck cars, crashes between AI cars, NaN, speed spread, frame time.
// Usage: node tools/traffic-phys-probe.mjs [outDir=out] [secs=60] [gpu=1]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [outDir = 'out', secs = '60', gpu = '1', nearR = ''] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wasm': 'application/wasm', '.ktx2': 'image/ktx2', '.hdr': 'application/octet-stream' };
const server = http.createServer((req, res) => { let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html'; const f = path.resolve(outDir, '.' + p); fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); }); }).listen(4383);
const args = gpu === '1' ? ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'];
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 900000, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto('http://localhost:4383/', { waitUntil: 'load' });
  await page.waitForSelector('#play', { timeout: 300000 }); await page.$eval('#play', (b) => b.click()); await sleep(4000);
  await page.evaluate((NR, FT) => {
    if (NR !== '') window.__dbg.Vehicle.nearR = +NR; const g = window.__game; g.introT = -1; window.__FT = FT;
    if (FT) { let k = 0; for (let tries = 0; tries < 400 && k < 6; tries++) { const v = g.traffic.spawnOne(g.player.x, g.player.z, 25, 140, FT); if (v) k++; } console.log('forced ' + FT + ' ' + k); } g.police.addStar = () => {}; g.crime = () => {};
    // record: per near-AI-car lane error, speeds, stuck time, AI-AI contacts, frame times
    const S = window.__tp = { n: 0, laneErr: [], speeds: [], nan: 0, nearCount: [], stuck: new Map(), hits: 0, frames: [], last: performance.now(), maxYawRate: 0, spins: 0, worst: [], laneStraight: [], upd: [], ids: new Map(), hist: new Map(), trace: null };
    const orig = g.traffic.update.bind(g.traffic);
    g.traffic.update = function (...a) {
      const t0 = performance.now(); const r = orig(...a); S.upd.push(performance.now() - t0);
      const now = performance.now(); S.frames.push(now - S.last); S.last = now;
      let near = 0;
      for (const v of g.traffic.vehicles) {
        if (!v.ai || v.driver !== 'ai' || v.dead) continue;
        if (!isFinite(v.x) || !isFinite(v.z) || !isFinite(v.h) || !isFinite(v.vx)) { S.nan++; continue; }
        if (v.kinematic) continue;
        near++;
        const sp = Math.hypot(v.vx, v.vz); S.speeds.push(sp);
        const p = g.traffic.lanePose(v.ai, v.ai.s, v.ai.lane);
        const e = Math.hypot(p.x - v.x, p.z - v.z); if (!v.ai.hold && !v.ai.dodge) { S.laneErr.push(e); ((S.byType ??= {})[v.type] ??= []).push(e); if (v.ai.s > 0.5 && v.ai.s < v.ai.ref.edge.len - 0.5) ((S.byTypeMid ??= {})[v.type] ??= []).push(e); }
        if (!v.ai.hold && !v.ai.dodge && v.ai.turnDir === undefined && v.ai.s > 12 && v.ai.ref.edge.len - v.ai.s > 12) S.laneStraight.push(e);
        { let H = S.hist.get(v); if (!H) S.hist.set(v, H = []); H.push([+v.x.toFixed(1), +v.z.toFixed(1), +v.h.toFixed(2), +v.ai.s.toFixed(1), v.ai.ref.edge.name ?? '', Math.round(v.ai.ref.edge.len), +p.x.toFixed(1), +p.z.toFixed(1), +p.h.toFixed(2), Math.round(sp * 3.6), +(v.steerVis ?? 0).toFixed(2), +(v.ai.target ?? 0).toFixed(1)]); if (H.length > (window.__FT ? 120 : 40)) H.shift(); if (e > 4 && !S.trace && (!window.__FT || v.type === window.__FT)) { S.trace = H.slice(window.__FT ? -120 : -10); S.tv = v; S.trace.push('--- lost'); } else if (S.tv === v && S.trace.length < 90) S.trace.push(H[H.length - 1]); }
        if (e > 3 && window.__FT && v.type === window.__FT) { const key = (v.ai.ref.edge.name ?? '?') + '|len' + Math.round(v.ai.ref.edge.len) + '|s' + (v.ai.s < 0.5 ? '0' : v.ai.s > v.ai.ref.edge.len - 0.5 ? 'end' : 'mid') + '|turnDir' + (v.ai.turnDir ?? '-') + '|hold' + (v.ai.hold ? 1 : 0) + '|kmh' + Math.round(sp * 3.6 / 5) * 5 + '|turn' + (v.ai.turn ?? 0).toFixed(1) + '|why' + (v.ai.why ?? '') + '|stop' + (v.ai.stop ? 1 : 0); (S.bad ??= {})[key] = (S.bad[key] ?? 0) + 1; }
        if (e > 4 && !v.ai.hold && S.worst.length < 400) S.worst.push({ e: +e.toFixed(1), type: v.type, kmh: Math.round(sp * 3.6), s: +v.ai.s.toFixed(1), len: Math.round(v.ai.ref.edge.len), next: !!v.ai.next, prev: !!v.ai.prev, turn: +(v.ai.turn ?? 0).toFixed(2), dodge: +(v.ai.dodge ?? 0).toFixed(1), rev: +(v.reverseT ?? 0).toFixed(1), headErr: +Math.abs(((p.h - v.h + Math.PI * 3) % (Math.PI * 2)) - Math.PI).toFixed(2), id: S.ids.get(v) ?? (S.ids.set(v, S.ids.size), S.ids.size - 1) });
        S.maxYawRate = Math.max(S.maxYawRate, Math.abs(v.w || 0));
        const vF = v.vx * Math.cos(v.h) + v.vz * Math.sin(v.h);
        if (sp > 3 && Math.abs(vF) < sp * 0.7) S.spins++;
        const k = v.id ?? v; const st = S.stuck.get(k) ?? 0;
        S.stuck.set(k, sp < 0.3 && !v.ai.hold && !v.ai.stop && (v.ai.target ?? 0) > 3 ? st + 1 / 60 : 0);
      }
      S.nearCount.push(near); S.n++;
      return r;
    };
  }, nearR, process.env.FT || '');
  await sleep(+secs * 1000);
  const r = await page.evaluate(() => {
    const S = window.__tp, g = window.__game;
    const q = (a, p) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return +b[Math.min(b.length - 1, Math.floor(p * b.length))].toFixed(2); };
    const stuckLong = [...S.stuck.values()].filter((t) => t > 8).length;
    const far = g.traffic.vehicles.filter((v) => v.ai && v.kinematic).length;
    return { updates: S.n, nearAvg: +(S.nearCount.reduce((a, b) => a + b, 0) / Math.max(1, S.nearCount.length)).toFixed(1), farKinematic: far, total: g.traffic.vehicles.length,
      laneStraight: { p50: q(S.laneStraight, 0.5), p90: q(S.laneStraight, 0.9), p99: q(S.laneStraight, 0.99), max: q(S.laneStraight, 1) }, laneErr: { p50: q(S.laneErr, 0.5), p90: q(S.laneErr, 0.9), p99: q(S.laneErr, 0.99), max: q(S.laneErr, 1) }, speedKmh: { p50: q(S.speeds, 0.5) * 3.6, p90: q(S.speeds, 0.9) * 3.6 },
      nan: S.nan, stuckOver8s: stuckLong, sidewaysSamples: S.spins, maxYawRate: +S.maxYawRate.toFixed(2), trafficMs: { p50: q(S.upd, 0.5), p95: q(S.upd, 0.95), p99: q(S.upd, 0.99) }, frameMs: { p50: q(S.frames, 0.5), p95: q(S.frames, 0.95), p99: q(S.frames, 0.99) }, worst: S.worst.filter((w, i, A) => A.findIndex((x) => x.id === w.id) === i).slice(0, 12), worstCount: S.worst.length, bad: Object.entries(S.bad ?? {}).sort((x, y) => y[1] - x[1]).slice(0, 15), byTypeMid: Object.fromEntries(Object.entries(S.byTypeMid ?? {}).map(([k, a]) => [k, { n: a.length, p90: q(a, 0.9), p99: q(a, 0.99), max: q(a, 1) }])), byType: Object.fromEntries(Object.entries(S.byType ?? {}).map(([k, a]) => [k, { n: a.length, p90: q(a, 0.9), p99: q(a, 0.99), max: q(a, 1) }])), trace: S.trace };
  });
  const { trace, ...rest } = r; console.log(JSON.stringify(rest)); if (trace) { console.log('trace x z h s edge len px pz ph kmh steer target'); for (const t of trace) console.log(JSON.stringify(t)); }
  console.log('errors', errs.length ? errs.slice(0, 6) : 'none');
} finally { await browser.close(); server.close(); }
