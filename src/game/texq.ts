/* Texture quality: the largest size a texture keeps on the graphics card, and anisotropic filtering.
   Big image textures (models, ground, walls) are scaled down on the CPU to the chosen size and sent again; the
   original stays in memory so a higher setting can bring it back. Canvas-drawn textures (screens, signs drawn live),
   render targets, data and compressed textures are left alone. The work is spread over frames (a few textures each)
   so the game never freezes while it changes. */

import * as THREE from 'three';

const CAP = [1024, 2048, 8192, 8192];
const ANISO = [1, 4, 8, 16];

type Img = HTMLImageElement | ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
const originals = new WeakMap<THREE.Source, Img>();
let level = -1;
let job = 0;

function imageLike(d: unknown): d is Img {
  return (typeof HTMLImageElement !== 'undefined' && d instanceof HTMLImageElement)
    || (typeof ImageBitmap !== 'undefined' && d instanceof ImageBitmap)
    || (typeof HTMLCanvasElement !== 'undefined' && d instanceof HTMLCanvasElement);
}
function size(d: Img) { return { w: (d as HTMLImageElement).naturalWidth || d.width, h: (d as HTMLImageElement).naturalHeight || d.height }; }

/** every texture the scene's materials use */
export function sceneTextures(scene: THREE.Object3D) {
  const set = new Set<THREE.Texture>();
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material;
    if (!m) return;
    for (const mat of (Array.isArray(m) ? m : [m]) as unknown as Record<string, unknown>[])
      for (const k in mat) { const t = mat[k] as THREE.Texture | null; if (t && t.isTexture) set.add(t); }
  });
  return set;
}

/**
 * Apply texture level q (0..3) to every texture in the scene. Resolves when done. `slice`: textures per frame
 * (Infinity during loading, when nothing is on screen yet).
 */
export async function applyTextureQuality(renderer: THREE.WebGLRenderer, scene: THREE.Object3D, q: number, slice = 4, onStep?: (f: number) => void) {
  const my = ++job;
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const aniso = Math.min(maxAniso, ANISO[q] ?? 8), cap = CAP[q] ?? 8192;
  const texs = [...sceneTextures(scene)];
  const seen = new Set<THREE.Source>();
  let n = 0;
  for (let i = 0; i < texs.length; i++) {
    if (my !== job) return;   // a newer setting took over
    const t = texs[i];
    if ((t as THREE.CanvasTexture).isCanvasTexture || (t as THREE.DataTexture).isDataTexture || (t as THREE.CompressedTexture).isCompressedTexture
      || (t as THREE.CubeTexture).isCubeTexture || t.isRenderTargetTexture || (t as THREE.VideoTexture).isVideoTexture) continue;
    let changed = false;
    if (t.anisotropy !== aniso && t.minFilter !== THREE.NearestFilter) { t.anisotropy = aniso; changed = true; }
    const src = t.source;
    if (!seen.has(src)) {
      seen.add(src);
      const orig = originals.get(src) ?? (imageLike(src.data) ? src.data as Img : null);
      if (orig) {
        const { w, h } = size(orig);
        const k = Math.min(1, cap / Math.max(w, h));
        const want: Img = k < 1 ? downscale(orig, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))) : orig;
        if (want !== src.data && !(k < 1 && src.data !== orig && size(src.data as Img).w === Math.round(w * k))) {
          if (!originals.has(src)) originals.set(src, orig);
          src.data = want; src.needsUpdate = true; changed = true;
        }
      }
    }
    if (changed) { t.needsUpdate = true; n++; }
    if (n >= slice) { n = 0; onStep?.(i / texs.length); await new Promise<void>((r) => requestAnimationFrame(() => r())); }
  }
  level = q;
  onStep?.(1);
}
export function textureLevel() { return level; }

function downscale(img: Img, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(img as CanvasImageSource, 0, 0, w, h);
  return c;
}
