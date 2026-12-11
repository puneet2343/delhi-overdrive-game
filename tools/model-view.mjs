// Look at downloaded models before using them: 4 views each (front 3/4, rear 3/4, side, close side) in hidden Chrome.
// Parts whose node name matches `hide` are left out (e.g. to see what sits behind the doors).
// Usage: node tools/model-view.mjs <shotDir> file.glb[:hideRegex] ...
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [shotDir, ...files] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const root = process.cwd();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary' };
const page0 = `<!doctype html><body style="margin:0;background:#9ab"><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three'; import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'; import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(900, 560); document.body.appendChild(r.domElement);
r.toneMapping = THREE.ACESFilmicToneMapping;
const sc = new THREE.Scene(); sc.background = new THREE.Color(0x9ab0c0);
sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
sc.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.2)); const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(5, 10, 4); sc.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x555a60 })); ground.rotation.x = -Math.PI / 2; sc.add(ground);
const cam = new THREE.PerspectiveCamera(35, 900 / 560, 0.05, 500);
window.view = async (url, hide) => {
  const g = (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)).scene;
  const re = hide ? new RegExp(hide, 'i') : null;
  if (re) { const del = []; g.traverse((o) => { if (re.test(o.name)) del.push(o); }); del.forEach((o) => o.parent && o.parent.remove(o)); }
  sc.add(g); g.updateMatrixWorld(true);
  { const b0 = new THREE.Box3().setFromObject(g), m = Math.max(...b0.getSize(new THREE.Vector3()).toArray()); window.rawMax = m; if (m > 30 || m < 0.3) { g.scale.multiplyScalar(4 / m); g.updateMatrixWorld(true); } }
  const bb = new THREE.Box3().setFromObject(g), s = bb.getSize(new THREE.Vector3()), c = bb.getCenter(new THREE.Vector3());
  g.position.sub(new THREE.Vector3(c.x, bb.min.y, c.z));
  window.dims = [s.x, s.y, s.z].map((v) => +v.toFixed(2));
  const L = Math.max(s.x, s.z), H = s.y;
  window.shot = (az, el, dist) => { cam.position.set(Math.cos(az) * dist * L, H * 0.5 + Math.sin(el) * dist * L, Math.sin(az) * dist * L); cam.lookAt(0, H * 0.45, 0); r.render(sc, cam); };
  window.clear = () => sc.remove(g);
};
window.ready = true;
</script>`;
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') { res.writeHead(200, { 'content-type': 'text/html' }).end(page0); return; }
  const f = path.resolve(root, '.' + p);
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(4360);
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('ERR', e.message));
  await page.setViewport({ width: 900, height: 560 });
  await page.goto('http://localhost:4360/'); await page.waitForFunction(() => window.ready);
  for (const arg of files) {
    const [file, hide] = arg.split(':');
    const name = path.basename(file, '.glb') + (hide ? '_hide' : '');
    await page.evaluate((u, h) => window.view(u, h), '/' + file.replace(/\\/g, '/'), hide || '');
    const views = [[0.6, 0.25, 1.15], [Math.PI + 0.6, 0.25, 1.15], [Math.PI / 2, 0.08, 1.2], [-Math.PI / 2 + 0.35, 0.12, 0.62]];
    for (let i = 0; i < views.length; i++) {
      await page.evaluate((v) => window.shot(...v), views[i]);
      await page.screenshot({ path: `${shotDir}/${name}_${i}.png` });
    }
    console.log(name, await page.evaluate(() => window.dims));
    await page.evaluate(() => window.clear());
  }
} finally { await browser.close(); server.close(); }
