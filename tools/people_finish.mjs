// After tools/people_prep.py: set the cut-out material to alpha-test, the body to opaque, then meshopt-compress.
// Also reduces the mesh to about <tris> triangles with meshoptimizer, which keeps texture seams and hair cards intact
// (Blender's collapse decimate tore them). Usage: node tools/people_finish.mjs <in.glb> <out.glb> [tris=18000]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import { weld, simplify, prune } from '@gltf-transform/functions';
import fs from 'node:fs';
await MeshoptEncoder.ready; await MeshoptDecoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const [src, dst, want = '18000'] = process.argv.slice(2);
const doc = await io.read(src);
for (const m of doc.getRoot().listMaterials()) {
  if (m.getName() === 'person_cut') { m.setAlphaMode('MASK').setAlphaCutoff(0.42).setDoubleSided(true); }
  else { m.setAlphaMode('OPAQUE').setDoubleSided(false); }
}
const triCount = () => doc.getRoot().listMeshes().reduce((a, m) => a + m.listPrimitives().reduce((b, p) => b + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0), 0);
const before = triCount();
if (before > +want) {
  await doc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: +want / before, error: 0.004, lockBorder: false }), prune());
  // a cut that stopped early (seams everywhere): allow a bigger error
  if (triCount() > +want * 1.3) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: +want / triCount(), error: 0.012 }));
}
console.log('tris', Math.round(before), '->', Math.round(triCount()));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(dst, doc);
console.log('finish', dst, (fs.statSync(dst).size / 1e6).toFixed(2), 'MB');
