import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'; await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })   // models are meshopt-compressed (tools/compress-glb.mjs);
const doc = await io.read(process.argv[2]);
for (const a of doc.getRoot().listAnimations()) {
  const ch = a.listChannels(); let dur = 0;
  for (const c of ch) { const t = c.getSampler().getInput().getArray(); dur = Math.max(dur, t[t.length - 1]); }
  console.log('anim', a.getName(), ch.length, 'ch', dur.toFixed(2), 's');
}
const sk = doc.getRoot().listSkins()[0]; if (sk) console.log('bones', sk.listJoints().map(j => j.getName()).join(' | ').slice(0, 900));
