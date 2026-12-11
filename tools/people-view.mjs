// Look at person models the way the game will: scaled to 1.75 m, arms lowered from the T-pose, lit like the game.
// One contact image per model: front, 3/4, back, face close-up. Usage: node tools/people-view.mjs <shotDir> file.glb ...
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import puppeteer from 'puppeteer-core';
const [shotDir, ...files] = process.argv.slice(2);
fs.mkdirSync(shotDir, { recursive: true });
const root = process.cwd();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.glb': 'model/gltf-binary' };
const page0 = `<!doctype html><body style="margin:0;background:#9ab"><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from 'three'; import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'; import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
const W = 1200, H = 600;
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(W, H); r.autoClear = false; document.body.appendChild(r.domElement);
r.toneMapping = THREE.ACESFilmicToneMapping; r.outputColorSpace = THREE.SRGBColorSpace;
const sc = new THREE.Scene(); sc.background = new THREE.Color(0xb8c4cc);
sc.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; sc.environmentIntensity = 0.5;
sc.add(new THREE.HemisphereLight(0xdfe8ff, 0x6b5a48, 1.1)); const sun = new THREE.DirectionalLight(0xfff2e0, 2.4); sun.position.set(4, 8, 5); sc.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(50, 50), new THREE.MeshStandardMaterial({ color: 0x8a8378 })); ground.rotation.x = -Math.PI / 2; sc.add(ground);
const cam = new THREE.PerspectiveCamera(30, (W / 4) / H, 0.02, 100);
let g = null;
window.view = async (url) => {
  g = (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(url)).scene;
  const bones = {}; g.traverse((o) => { if (o.isBone) bones[o.name.replace(/^mixamorig:?/, '')] = o; if (o.isMesh) { o.frustumCulled = false; } });
  // arms down from the T-pose (rotate upper arms toward the body in world space)
  g.updateMatrixWorld(true);
  for (const [side, sgn] of [['Left', 1], ['Right', -1]]) {
    const ua = bones[side + 'Arm'], fa = bones[side + 'ForeArm']; if (!ua || !fa) continue;
    const a = ua.getWorldPosition(new THREE.Vector3()), b = fa.getWorldPosition(new THREE.Vector3());
    const dir = b.clone().sub(a).normalize(), want = new THREE.Vector3(dir.x * 0.25, -1, dir.z * 0.25).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(dir, want);
    const pw = ua.parent.getWorldQuaternion(new THREE.Quaternion()), uw = ua.getWorldQuaternion(new THREE.Quaternion());
    ua.quaternion.copy(pw.invert().multiply(q.multiply(uw)));
  }
  g.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(g, true), s = bb.getSize(new THREE.Vector3());
  const k = 1.75 / s.y; g.scale.multiplyScalar(k); g.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(g, true), c = b2.getCenter(new THREE.Vector3());
  g.position.set(-c.x, -b2.min.y, -c.z); sc.add(g); g.updateMatrixWorld(true);
  const head = bones.Head ? bones.Head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 1.62, 0);
  // facing: from the hips' left-right axis
  const L = bones.LeftUpLeg?.getWorldPosition(new THREE.Vector3()), R = bones.RightUpLeg?.getWorldPosition(new THREE.Vector3());
  let face = 0; if (L && R) { const lat = L.sub(R); face = Math.atan2(lat.x, -lat.z); }
  r.clear();
  const views = [[0, 4.2, 0.9, 0.95], [0.7, 4.2, 0.9, 0.95], [Math.PI, 4.2, 0.9, 0.95], [0.35, 0.75, head.y, head.y - 0.02]];
  views.forEach(([az, d, y, ly], i) => {
    const a = face + az; cam.position.set(Math.sin(a) * d, y, Math.cos(a) * d); cam.lookAt(0, ly, 0);
    if (i === 3) cam.lookAt(head.x, ly, head.z);
    r.setViewport(i * W / 4, 0, W / 4, H); r.setScissor(i * W / 4, 0, W / 4, H); r.setScissorTest(true); r.clear(); r.render(sc, cam);
  });
  sc.remove(g);
  return [s.x, s.y, s.z].map((v) => +v.toFixed(2));
};
window.ready = true;
</script>`;
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') { res.writeHead(200, { 'content-type': 'text/html' }).end(page0); return; }
  const f = path.resolve(root, '.' + p);
  fs.readFile(f, (err, data) => { if (err) { res.writeHead(404).end(); return; } res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(data); });
}).listen(0); await new Promise((r) => server.on('listening', r)); const PORT = server.address().port;
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, protocolTimeout: 600000, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('ERR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text()); });
  await page.setViewport({ width: 1200, height: 600 });
  await page.goto(`http://localhost:${PORT}/`); await page.waitForFunction(() => window.ready);
  for (const file of files) {
    const name = path.basename(file, '.glb');
    const dims = await page.evaluate((u) => window.view(u), '/' + file.replace(/\\/g, '/'));
    await page.screenshot({ path: `${shotDir}/${name}.png` });
    console.log(name, dims);
  }
} finally { await browser.close(); server.close(); }
