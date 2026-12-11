// Shrink downloaded models for the web: textures -> webp (max size), prune/dedup/weld.
// node tools/optimize_models.mjs name:maxTex[:simplifyRatio[:maxError]] ...
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, weld, textureCompress, resample, simplify } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'; await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })   // models are meshopt-compressed (tools/compress-glb.mjs);
fs.mkdirSync('public/assets/models', { recursive: true });
for (const arg of process.argv.slice(2)) {
  const [name, max = '1024', ratio, err = '0.02'] = arg.split(':');
  const doc = await io.read(`data/sketchfab_raw/${name}.glb`);
  await MeshoptSimplifier.ready;
  const simp = ratio ? [simplify({ simplifier: MeshoptSimplifier, ratio: +ratio, error: +err })] : [];
  await doc.transform(dedup(), weld(), ...simp, resample(), prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [+max, +max], quality: 82 }));
  const out = `public/assets/models/${name}.glb`;
  await io.write(out, doc);
  console.log(name, (fs.statSync(`data/sketchfab_raw/${name}.glb`).size / 1e6).toFixed(1), '->', (fs.statSync(out).size / 1e6).toFixed(2), 'MB');
}
