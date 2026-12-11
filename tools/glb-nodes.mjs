// List a glb's named nodes (with mesh triangle counts) to find separate doors / wheels / interior parts.
// Usage: node tools/glb-nodes.mjs file.glb [filterRegex]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'; await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })   // models are meshopt-compressed (tools/compress-glb.mjs);
const [file, filt] = process.argv.slice(2);
const doc = await io.read(file);
const re = filt ? new RegExp(filt, 'i') : null;
let total = 0, nodes = 0;
const walk = (n, depth) => {
  nodes++;
  const m = n.getMesh();
  let tris = 0;
  if (m) for (const p of m.listPrimitives()) { const idx = p.getIndices(); const pos = p.getAttribute('POSITION'); tris += (idx ? idx.getCount() : pos ? pos.getCount() : 0) / 3; }
  total += tris;
  const name = n.getName();
  if (!re || re.test(name)) console.log(`${'  '.repeat(Math.min(depth, 8))}${name}${tris ? ' [' + tris + ']' : ''}`);
  for (const c of n.listChildren()) walk(c, depth + 1);
};
for (const s of doc.getRoot().listScenes()) for (const n of s.listChildren()) walk(n, 0);
console.log(`-- ${nodes} nodes, ${total} tris`);
