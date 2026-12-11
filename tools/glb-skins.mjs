// Skeletons, animations, triangles and materials of GLB files. Usage: node tools/glb-skins.mjs file.glb ...
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
for (const f of process.argv.slice(2)) {
  try {
    const d = await io.read(f); const r = d.getRoot();
    const skins = r.listSkins().map((s) => s.listJoints().length);
    const tris = r.listMeshes().reduce((a, m) => a + m.listPrimitives().reduce((b, p) => b + (p.getIndices() ? p.getIndices().getCount() : p.getAttribute('POSITION').getCount()) / 3, 0), 0);
    console.log(f.split('/').pop(), 'skins', JSON.stringify(skins), 'anims', r.listAnimations().length, 'tris', Math.round(tris), 'mats', r.listMaterials().length);
  } catch (e) { console.log(f, 'ERR', e.message); }
}
