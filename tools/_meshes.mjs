import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/core';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'; await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })   // models are meshopt-compressed (tools/compress-glb.mjs);
const doc = await io.read(process.argv[2]);
for (const n of doc.getRoot().listNodes()) {
  if (!n.getMesh()) continue;
  const b = getBounds(n); const s = b.max.map((v, i) => (v - b.min[i]).toFixed(2));
  const tris = n.getMesh().listPrimitives().reduce((a, p) => a + (p.getIndices()?.getCount() ?? 0) / 3, 0);
  console.log(n.getName(), s.join('x'), 'ctr', b.min.map((v, i) => ((v + b.max[i]) / 2).toFixed(2)).join(','), tris, n.getMesh().listPrimitives().map(p => p.getMaterial()?.getName()).join('/'));
}
