// Spine bones named by their place in the chain: Hips -> Spine -> Spine1 -> Spine2 (some source models count down
// from the chest). Fixes the names in place in public/assets/models/people/*.glb. Usage: node tools/people_fixspine.mjs
import fs from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const dir = 'public/assets/models/people';
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.glb'))) {
  const doc = await io.read(`${dir}/${f}`);
  const hips = doc.getRoot().listNodes().find((n) => /^(mixamorig:)?hips$/i.test(n.getName()));
  if (!hips) continue;
  const chain = [];
  let n = hips;
  for (;;) {
    const next = n.listChildren().find((c) => /^(mixamorig:)?spine\d?$/i.test(c.getName()));
    if (!next) break;
    chain.push(next); n = next;
  }
  const want = chain.map((_, i) => (i ? `Spine${i}` : 'Spine'));
  const pre = chain[0]?.getName().match(/^mixamorig:?/i)?.[0] ?? '';
  if (chain.every((c, i) => c.getName() === pre + want[i])) continue;
  console.log(f, chain.map((c) => c.getName()).join('>'), '->', want.join('>'));
  chain.forEach((c, i) => c.setName(pre + want[i]));
  await io.write(`${dir}/${f}`, doc);
}
