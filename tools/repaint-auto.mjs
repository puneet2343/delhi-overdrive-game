// Delhi CNG auto colours for the downloaded auto-rickshaw (alnmathew, CC-BY): the yellow body paint becomes Delhi
// green, the black canvas roof becomes yellow (the seats keep their dark cover). Writes a meshopt-compressed GLB.
// Usage: node tools/repaint-auto.mjs <in.glb> <out.glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
const [src, dst] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(src);
const root = doc.getRoot();

async function remap(tex, fn) {
  const { data, info } = await sharp(Buffer.from(tex.getImage())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = fn(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    data[i] = Math.round(Math.min(1, Math.max(0, r)) * 255); data[i + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255); data[i + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
  }
  const out = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).webp({ quality: 85 }).toBuffer();
  tex.setImage(new Uint8Array(out)); tex.setMimeType('image/webp');
}

// body: saturated yellow / orange paint -> Delhi auto green; rust, black trim, white stay as they are
const body = root.listMaterials().find((m) => m.getName() === 'Body_01');
await remap(body.getBaseColorTexture(), (r, g, b) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
  let h = 0; if (mx !== mn) h = mx === r ? ((g - b) / (mx - mn)) * 60 : mx === g ? (2 + (b - r) / (mx - mn)) * 60 : (4 + (r - g) / (mx - mn)) * 60; if (h < 0) h += 360;
  if (!(h > 30 && h < 70 && sat > 0.45)) return [r, g, b];
  const v = mx * 0.62;   // a deep green with the paint's own light and dark
  return [v * 0.1, v * 0.48, v * 0.2];
});

// roof: the highest triangles of the "Top" mesh get a yellow copy of its canvas
const topMat = root.listMaterials().find((m) => m.getName() === 'material');
const yellow = topMat.clone().setName('roof_yellow');
const ytex = topMat.getBaseColorTexture().clone().setName('roof_yellow');
yellow.setBaseColorTexture(ytex);
await remap(ytex, (r, g, b) => { const l = 0.3 * r + 0.59 * g + 0.11 * b, k = 0.55 + l * 1.6; return [0.95 * k, 0.74 * k, 0.1 * k]; });
let moved = 0;
for (const mesh of root.listMeshes()) for (const prim of [...mesh.listPrimitives()]) {
  if (prim.getMaterial() !== topMat) continue;
  const pos = prim.getAttribute('POSITION'), idx = prim.getIndices();
  const y0 = pos.getMin([])[1], y1 = pos.getMax([])[1], cut = y0 + (y1 - y0) * (+process.env.CUT || 0.6);
  const n = idx ? idx.getCount() : pos.getCount(), keep = [], roof = [], t = [], p = [0, 0, 0];
  for (let i = 0; i < n; i += 3) {
    let cy = 0; for (let j = 0; j < 3; j++) { t[j] = idx ? idx.getScalar(i + j) : i + j; pos.getElement(t[j], p); cy += p[1] / 3; }
    (cy > cut ? roof : keep).push(t[0], t[1], t[2]);
  }
  if (!roof.length) continue;
  const mk = (arr) => doc.createAccessor().setType('SCALAR').setArray(pos.getCount() > 65535 ? new Uint32Array(arr) : new Uint16Array(arr)).setBuffer(root.listBuffers()[0]);
  prim.setIndices(mk(keep));
  const rp = prim.clone(); rp.setIndices(mk(roof)); rp.setMaterial(yellow); mesh.addPrimitive(rp);
  moved += roof.length / 3;
}
console.log('roof triangles', moved);
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(dst, doc);
console.log('ok', dst);
