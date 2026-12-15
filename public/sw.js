// Delhi Overdrive: keeps the game's files on this computer after the first visit, so later starts load from disk
// instead of downloading ~80 MB again.
//  - /_next/static/* (code, file names change with every build): taken from disk, fetched once.
//  - models, textures, sky, map data: taken from disk at once; checked for a newer copy in the background, so a
//    changed file shows on the next start.
//  - the page itself: always asked from the server first, disk only when offline.
// A hard refresh (Ctrl+F5) skips all of this and loads everything fresh.
const CODE = 'do-code-v1';
const FILES = 'do-files-v1';
const PAGES = 'do-pages-v1';
const KEEP = [CODE, FILES, PAGES];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (!KEEP.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function fromDiskFirst(req, name) {
  const c = await caches.open(name);
  const hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) c.put(req, res.clone());
  return res;
}

async function diskThenRefresh(e, req) {
  const c = await caches.open(FILES);
  const hit = await c.match(req);
  const refresh = fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) return c.put(req, res.clone()).then(() => res);
    return res;
  });
  if (hit) { e.waitUntil(refresh.catch(() => undefined)); return hit; }
  return refresh;
}

async function serverFirst(req) {
  const c = await caches.open(PAGES);
  try {
    const res = await fetch(req);
    if (res.ok) c.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await c.match(req);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (p.startsWith('/admin') || p.startsWith('/api/')) return;   // admin page and server answers: never kept on disk
  if (p.startsWith('/_next/static/')) e.respondWith(fromDiskFirst(req, CODE));
  else if (p.startsWith('/assets/') || /\.(json|glb|webp|jpg|png|hdr|ktx2|bin|wasm)$/.test(p)) e.respondWith(diskThenRefresh(e, req));
  else if (req.mode === 'navigate' || p.endsWith('.html') || p === '/') e.respondWith(serverFirst(req));
});
