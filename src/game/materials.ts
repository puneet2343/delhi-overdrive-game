/** Photo-real (PBR) materials from CC0 Poly Haven textures, projected in world space (no UVs needed). */
import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export type TexName = 'road' | 'grass' | 'pave' | 'redstone' | 'buffstone' | 'plaster' | 'plaster2';
const NAMES: TexName[] = ['road', 'grass', 'pave', 'redstone', 'buffstone', 'plaster', 'plaster2'];

export const tex: Partial<Record<TexName, THREE.Texture>> = {};
export let sky: THREE.Texture | null = null;

export async function loadAssets(base: string, renderer: THREE.WebGLRenderer, mobile: boolean) {
  const tl = new THREE.TextureLoader();
  const aniso = Math.min(mobile ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const jobs: Promise<unknown>[] = NAMES.map(async (n) => {
    const t = await tl.loadAsync(`${base}/assets/tex/${n}_diff.jpg`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    tex[n] = t;
  });
  // (the daytime sky photo is no longer loaded: the sky is generated in the game, see Game.buildDaySky)
  await Promise.all(jobs);
}

interface TriOpts {
  tex: TexName;
  scale: number;          // texture repeats per metre
  color?: THREE.ColorRepresentation;
  roughness?: number;
  vertexColors?: boolean;
  offset?: number;        // polygon offset layer (roads)
  flat?: boolean;
  boost?: number;         // brightness multiplier for the texture
  planar?: boolean;       // flat ground: one top-down projection (cheaper)
}

/** MeshStandardMaterial that samples its texture tri-planar in world space, with a second
 *  scale blended in to hide tiling. Vertex colours (if any) tint the texture. */
export function triMat(o: TriOpts): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: o.color ?? 0xffffff,
    roughness: o.roughness ?? 0.9,
    metalness: 0,
    vertexColors: !!o.vertexColors,
    flatShading: !!o.flat,
  });
  if (o.offset) { m.polygonOffset = true; m.polygonOffsetFactor = -o.offset; m.polygonOffsetUnits = -o.offset * 4; }
  const t = tex[o.tex];
  if (!t) return m;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.triMap = { value: t };
    sh.uniforms.triScale = { value: o.scale };
    sh.vertexShader = 'varying vec3 vTriPos;\nvarying vec3 vTriNrm;\n' + sh.vertexShader.replace(
      '#include <worldpos_vertex>',
      `#include <worldpos_vertex>
      vec4 triW = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        triW = instanceMatrix * triW;
      #endif
      vTriPos = (modelMatrix * triW).xyz;
      vTriNrm = normalize(mat3(modelMatrix) * objectNormal);`,
    );
    sh.fragmentShader = 'uniform sampler2D triMap;\nuniform float triScale;\nvarying vec3 vTriPos;\nvarying vec3 vTriNrm;\n' +
      (o.planar ? `vec4 triSample(float s) { return texture2D(triMap, vTriPos.xz * s); }\n` : `vec4 triSample(float s) {
        vec3 bw = pow(abs(normalize(vTriNrm)), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
        // a wall or a roof faces mostly one way: projections that add under 1% are skipped (same picture, a third
        // of the texture reads; neighbouring pixels share the branch, so the graphics chip really skips them)
        bw = step(0.01, bw) * bw; bw /= (bw.x + bw.y + bw.z);
        // mip level from gradients taken outside the branches (so edges between faces sample the right mip)
        vec2 ua = vTriPos.zy * s, ub = vTriPos.xz * s, uc = vTriPos.xy * s;
        vec2 ax = dFdx(ua), ay = dFdy(ua), bx = dFdx(ub), by = dFdy(ub), cx = dFdx(uc), cy = dFdy(uc);
        vec4 c = vec4(0.0);
        if (bw.x > 0.0) c += textureGrad(triMap, ua, ax, ay) * bw.x;
        if (bw.y > 0.0) c += textureGrad(triMap, ub, bx, by) * bw.y;
        if (bw.z > 0.0) c += textureGrad(triMap, uc, cx, cy) * bw.z;
        return c;
      }\n`) + sh.fragmentShader.replace(
      '#include <map_fragment>',
      `vec4 triA = triSample(triScale);
       vec4 triB = triSample(triScale * 0.23);
       diffuseColor.rgb *= mix(triA.rgb, triB.rgb, 0.35) * ${(o.boost ?? 1.9).toFixed(2)};`,
    );
  };
  m.customProgramCacheKey = () => `tri-${o.tex}-${o.scale}-${o.boost ?? 1.9}-${o.planar ? 1 : 0}`;
  return m;
}
