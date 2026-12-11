// Lossless download shrink for the game's models: EXT_meshopt_compression on the geometry buffers, floats kept as
// floats (no quantization: every vertex position, normal, uv and weight comes out bit-identical, node transforms and
// vertex order unchanged), so nothing measured from the models in code can move.
// Usage: node tools/compress-glb.mjs <in.glb|dir> <outDir> [--check]
//   --check: decode the output again and compare every accessor with the input, byte for byte.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import fs from 'node:fs'; import path from 'node:path';
const [src, outDir, flag] = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const files = fs.statSync(src).isDirectory() ? fs.readdirSync(src).filter((f) => f.endsWith('.glb')).map((f) => path.join(src, f)) : [src];
fs.mkdirSync(outDir, { recursive: true });
let a = 0, b = 0, bad = 0;
for (const f of files) {
  const doc = await io.read(f);
  if (doc.getRoot().listExtensionsUsed().some((e) => e.extensionName === 'EXT_meshopt_compression')) { console.log('skip (already compressed)', path.basename(f)); continue; }
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const out = path.join(outDir, path.basename(f));
  await io.write(out, doc);
  const s0 = fs.statSync(f).size, s1 = fs.statSync(out).size; a += s0; b += s1;
  let note = '';
  if (flag === '--check') {
    // index lists may start each triangle at another corner (same triangle, same winding): compare them that way
    const indexSet = (d) => { const s = new Set(); for (const m of d.getRoot().listMeshes()) for (const pr of m.listPrimitives()) if (pr.getIndices() && pr.getMode() === 4) s.add(pr.getIndices()); return s; };
    const dA = await io.read(f), dB = await io.read(out), iA = indexSet(dA);
    const A = dA.getRoot().listAccessors(), B = dB.getRoot().listAccessors();
    let diff = A.length !== B.length ? 1 : 0;
    const tri = (a, k) => { const p = a[k], q = a[k + 1], r = a[k + 2]; return p <= q && p <= r ? [p, q, r] : q <= p && q <= r ? [q, r, p] : [r, p, q]; };
    for (let i = 0; !diff && i < A.length; i++) {
      const x = A[i].getArray(), y = B[i].getArray();
      if (!x || !y || x.constructor !== y.constructor || x.length !== y.length) { diff = 1; break; }
      if (iA.has(A[i])) { for (let k = 0; k + 2 < x.length; k += 3) { const u = tri(x, k), v = tri(y, k); if (u[0] !== v[0] || u[1] !== v[1] || u[2] !== v[2]) { diff = 1; break; } } continue; }
      const xb = new Uint8Array(x.buffer, x.byteOffset, x.byteLength), yb = new Uint8Array(y.buffer, y.byteOffset, y.byteLength);
      for (let k = 0; k < xb.length; k++) if (xb[k] !== yb[k]) { diff = 1; break; }
    }
    note = diff ? ' DIFFERENT' : ' identical'; if (diff) bad++;
  }
  console.log(path.basename(f).padEnd(22), (s0 / 1048576).toFixed(2).padStart(7), '->', (s1 / 1048576).toFixed(2).padStart(6), 'MB' + note);
}
console.log('TOTAL', (a / 1048576).toFixed(1), '->', (b / 1048576).toFixed(1), 'MB', bad ? bad + ' DIFFERENT' : '');
