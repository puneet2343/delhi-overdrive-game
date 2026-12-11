// node tools/inspect_glb.mjs file.glb [depth]  -> scene tree with triangle counts, bounds, textures, animations
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { getBounds } from '@gltf-transform/core';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'; await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const [file, depthArg = '2'] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })   // models are meshopt-compressed (tools/compress-glb.mjs);
const doc = await io.read(file);
const root = doc.getRoot();
const tris = (node) => { let t = 0; node.traverse((n) => { const m = n.getMesh(); if (m) for (const p of m.listPrimitives()) { const i = p.getIndices(); t += (i ? i.getCount() : p.getAttribute('POSITION').getCount()) / 3; } }); return t; };
const maxD = +depthArg;
const walk = (n, d) => {
  const b = getBounds(n); const sz = b.max.map((v, i) => (v - b.min[i]).toFixed(1)).join('x');
  console.log('  '.repeat(d) + `${n.getName() || '(node)'}  tris=${Math.round(tris(n))} size=${sz} ctr=${b.min.map((v,i)=>((v+b.max[i])/2).toFixed(1)).join(',')}`);
  if (d < maxD) n.listChildren().forEach((c) => walk(c, d + 1));
};
for (const s of root.listScenes()) s.listChildren().forEach((n) => walk(n, 0));
console.log('textures:', root.listTextures().map((t) => `${t.getName()||'tex'}:${t.getSize()?.join('x')}:${Math.round(t.getImage().byteLength/1024)}KB`).join(' '));
console.log('materials:', root.listMaterials().length, 'anims:', root.listAnimations().map((a) => a.getName()).join(', '), 'skins:', root.listSkins().length);
