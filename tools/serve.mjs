// Local static server for out/: node tools/serve.mjs [port]
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const root = path.resolve('out'), port = +(process.argv[2] || 3000);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.webp': 'image/webp' };
http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  // /clear-cache: the browser drops everything it saved for this local site (cached files, the game's offline copy
  // / service worker, saved settings), then goes back to the game
  if (p === '/clear-cache') {
    res.writeHead(200, { 'content-type': 'text/html', 'clear-site-data': '"cache", "storage"', 'cache-control': 'no-store' })
      .end('<!doctype html><meta charset="utf-8"><title>Cache cleared</title><body style="font:16px system-ui;background:#111;color:#eee;padding:40px">Local cache cleared. Loading the game…<script>setTimeout(()=>location.replace("/"),800)</script>');
    return;
  }
  if (p.endsWith('/')) p += 'index.html';
  const f = path.resolve(root, '.' + p);
  if (!f.startsWith(root)) { res.writeHead(403).end(); return; }
  fs.stat(f, (se, st) => {
    if (se || !st.isFile()) { res.writeHead(404).end('not found'); return; }
    // unchanged file: answer "not modified" so the game's saved copy (public/sw.js) is used without a download
    const lm = st.mtime.toUTCString();
    if (req.headers['if-modified-since'] === lm) { res.writeHead(304, { 'last-modified': lm, 'cache-control': 'no-cache' }).end(); return; }
    fs.readFile(f, (e, d) => { if (e) { res.writeHead(404).end('not found'); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache', 'last-modified': lm }).end(d); });
  });
}).listen(port, '127.0.0.1', () => console.log(`Delhi Overdrive on http://localhost:${port}`));
