// Triangles, draw primitives, materials, textures and file size of each GLB. Usage: node tools/glb-stats.mjs <dir|file>...
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import fs from 'node:fs'; import path from 'node:path';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'; await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })   // models are meshopt-compressed (tools/compress-glb.mjs);
const files = process.argv.slice(2).flatMap((p) => fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith('.glb')).map((f) => path.join(p, f)) : [p]);
const rows = [];
for (const f of files) {
  const doc = await io.read(f); const root = doc.getRoot();
  let tris = 0, prims = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) { prims++; const idx = p.getIndices(); const n = idx ? idx.getCount() : p.getAttribute('POSITION').getCount(); tris += n / 3; }
  const tex = root.listTextures().map((t) => { const s = t.getSize(); return s ? Math.max(s[0], s[1]) : 0; });
  rows.push([path.basename(f), Math.round(tris / 1000) + 'k tri', prims + ' prims', root.listMaterials().length + ' mats', tex.length + ' tex (max ' + Math.max(0, ...tex) + ')', (fs.statSync(f).size / 1e6).toFixed(1) + ' MB']);
}
rows.sort((a, b) => parseInt(b[1]) - parseInt(a[1]));
for (const r of rows) console.log(r.join('  '));
