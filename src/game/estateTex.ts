/** Canvas-painted textures for the Parliament interiors and grounds (all our own, no downloads). */
import * as THREE from 'three';
import { mulberry32 } from './util';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!];
}
function toTex(c: HTMLCanvasElement, repeat = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
const cache = new Map<string, THREE.CanvasTexture>();
function cached(key: string, make: () => THREE.CanvasTexture) {
  let t = cache.get(key);
  if (!t) cache.set(key, t = make());
  return t;
}

/** White Makrana-style marble, 2 m slabs with a red sandstone inlay grid. One tile = 4 m. */
export function marbleTex() {
  return cached('marble', () => {
    const [c, g] = canvas(512, 512);
    const r = mulberry32(5);
    g.fillStyle = '#ece7de'; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 4; i++) {           // four slabs, each a slightly different white
      const x = (i % 2) * 256, y = Math.floor(i / 2) * 256;
      g.fillStyle = `rgba(${225 + r() * 20},${220 + r() * 18},${210 + r() * 16},0.6)`;
      g.fillRect(x, y, 256, 256);
      g.strokeStyle = 'rgba(150,145,140,0.25)';
      for (let v = 0; v < 5; v++) {         // soft veins
        g.lineWidth = 0.6 + r() * 1.4;
        g.beginPath();
        let px = x + r() * 256, py = y + r() * 256;
        g.moveTo(px, py);
        for (let s = 0; s < 6; s++) { px += (r() - 0.3) * 60; py += (r() - 0.5) * 60; g.lineTo(px, py); }
        g.stroke();
      }
    }
    g.strokeStyle = '#a4553e'; g.lineWidth = 10;   // inlay
    g.strokeRect(5, 5, 502, 502);
    g.lineWidth = 4; g.beginPath(); g.moveTo(256, 0); g.lineTo(256, 512); g.moveTo(0, 256); g.lineTo(512, 256); g.stroke();
    g.fillStyle = '#2f6b55';
    for (const [x, y] of [[256, 256], [0, 0], [512, 0], [0, 512], [512, 512]]) {
      g.beginPath(); g.moveTo(x, y - 18); g.lineTo(x + 18, y); g.lineTo(x, y + 18); g.lineTo(x - 18, y); g.closePath(); g.fill();
    }
    return toTex(c);
  });
}

/** Hand-woven carpet: deep colour with a fine motif grid. */
export function carpetTex(base: string, motif: string) {
  return cached('carpet' + base, () => {
    const [c, g] = canvas(256, 256);
    g.fillStyle = base; g.fillRect(0, 0, 256, 256);
    const r = mulberry32(9);
    for (let i = 0; i < 2500; i++) {           // woven noise
      g.fillStyle = `rgba(0,0,0,${r() * 0.08})`; g.fillRect(r() * 256, r() * 256, 2, 2);
    }
    g.strokeStyle = motif; g.lineWidth = 2;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const cx = x * 64 + 32, cy = y * 64 + 32;
      g.beginPath();
      for (let k = 0; k < 8; k++) {             // small lotus/feather rosette
        const a = (k / 8) * Math.PI * 2;
        g.moveTo(cx, cy); g.quadraticCurveTo(cx + Math.cos(a + 0.4) * 14, cy + Math.sin(a + 0.4) * 14, cx + Math.cos(a) * 12, cy + Math.sin(a) * 12);
      }
      g.stroke();
    }
    return toTex(c);
  });
}

/** Lok Sabha ceiling: peacock feathers fanning out from the centre, teal and gold. Not tiled. */
export function peacockCeiling() {
  return cached('peacock', () => {
    const S = 1024;
    const [c, g] = canvas(S, S);
    const grd = g.createRadialGradient(S / 2, S / 2, 40, S / 2, S / 2, S * 0.7);
    grd.addColorStop(0, '#f3e1a6'); grd.addColorStop(0.25, '#2c7d74'); grd.addColorStop(1, '#173f3d');
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
    for (let ring = 0; ring < 5; ring++) {
      const R = 120 + ring * 95, n = 18 + ring * 10;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + ring * 0.13;
        const x = S / 2 + Math.cos(a) * R, y = S / 2 + Math.sin(a) * R;
        g.save(); g.translate(x, y); g.rotate(a + Math.PI / 2);
        // feather eye: gold rim, blue-green, dark centre
        g.fillStyle = '#d9b45a'; g.beginPath(); g.ellipse(0, 0, 20, 34, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#1f8f7f'; g.beginPath(); g.ellipse(0, 2, 15, 26, 0, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#123a6b'; g.beginPath(); g.ellipse(0, 4, 8, 13, 0, 0, Math.PI * 2); g.fill();
        g.strokeStyle = 'rgba(217,180,90,0.55)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, 34); g.lineTo(0, 34 + 60); g.stroke();
        g.restore();
      }
    }
    g.fillStyle = '#fff4cf'; g.beginPath(); g.arc(S / 2, S / 2, 70, 0, Math.PI * 2); g.fill();   // skylight
    return toTex(c, false);
  });
}

/** Rajya Sabha ceiling: concentric lotus petals in maroon, rose and gold. Not tiled. */
export function lotusCeiling() {
  return cached('lotus', () => {
    const S = 1024;
    const [c, g] = canvas(S, S);
    g.fillStyle = '#5a1a1f'; g.fillRect(0, 0, S, S);
    for (let ring = 6; ring >= 0; ring--) {
      const R = 70 + ring * 70, n = 12 + ring * 4;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + (ring % 2) * (Math.PI / n);
        g.save(); g.translate(S / 2, S / 2); g.rotate(a);
        g.fillStyle = ring % 2 ? '#c76a78' : '#e8a3a8';
        g.strokeStyle = '#d6b46a'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(R - 60, 0);
        g.quadraticCurveTo(R - 10, -34, R + 40, 0); g.quadraticCurveTo(R - 10, 34, R - 60, 0);
        g.fill(); g.stroke(); g.restore();
      }
    }
    g.fillStyle = '#fff0d0'; g.beginPath(); g.arc(S / 2, S / 2, 60, 0, Math.PI * 2); g.fill();
    return toTex(c, false);
  });
}

/** Constitution Hall: brass ceiling with the night sky (stars + constellation lines). Not tiled. */
export function starCeiling() {
  return cached('stars', () => {
    const S = 1024;
    const [c, g] = canvas(S, S);
    const grd = g.createRadialGradient(S / 2, S / 2, 20, S / 2, S / 2, S * 0.7);
    grd.addColorStop(0, '#fff6d6'); grd.addColorStop(0.12, '#c9963e'); grd.addColorStop(1, '#6e4a1c');
    g.fillStyle = grd; g.fillRect(0, 0, S, S);
    const r = mulberry32(1950);
    const stars: [number, number][] = [];
    for (let i = 0; i < 700; i++) {
      const x = r() * S, y = r() * S, m = r();
      stars.push([x, y]);
      g.fillStyle = `rgba(255,${235 + m * 20},${190 + m * 60},${0.5 + m * 0.5})`;
      g.beginPath(); g.arc(x, y, 0.8 + m * m * 3.2, 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = 'rgba(255,240,200,0.35)'; g.lineWidth = 1.2;
    for (let i = 0; i < 40; i++) {
      const a = stars[Math.floor(r() * stars.length)];
      let b = a;
      g.beginPath(); g.moveTo(a[0], a[1]);
      for (let k = 0; k < 4; k++) {
        b = [b[0] + (r() - 0.5) * 120, b[1] + (r() - 0.5) * 120];
        g.lineTo(b[0], b[1]);
      }
      g.stroke();
    }
    g.strokeStyle = 'rgba(255,230,170,0.5)'; g.lineWidth = 3;
    for (const R of [200, 330, 470]) { g.beginPath(); g.arc(S / 2, S / 2, R, 0, Math.PI * 2); g.stroke(); }
    return toTex(c, false);
  });
}

/** Wall mural panel (folk-art inspired bands of motifs). */
export function muralTex(seed: number) {
  return cached('mural' + seed, () => {
    const [c, g] = canvas(512, 256);
    const r = mulberry32(seed);
    const pal = ['#b5482c', '#e2b04a', '#1f5f7a', '#2d7a4b', '#6b2f6b', '#f0e2c0'];
    g.fillStyle = '#efe0bd'; g.fillRect(0, 0, 512, 256);
    for (let band = 0; band < 4; band++) {
      const y = band * 64;
      g.fillStyle = pal[(band + seed) % pal.length]; g.fillRect(0, y + 2, 512, 4);
      for (let k = 0; k < 9; k++) {
        const x = 28 + k * 57, col = pal[Math.floor(r() * pal.length)];
        g.fillStyle = col;
        const kind = Math.floor(r() * 3);
        g.beginPath();
        if (kind === 0) g.arc(x, y + 34, 18, 0, Math.PI * 2);
        else if (kind === 1) { g.moveTo(x, y + 12); g.lineTo(x + 20, y + 56); g.lineTo(x - 20, y + 56); }
        else { g.ellipse(x, y + 34, 24, 12, r() * 3, 0, Math.PI * 2); }
        g.fill();
        g.strokeStyle = '#3a2a1a'; g.lineWidth = 2; g.stroke();
      }
    }
    g.strokeStyle = '#8a6a2a'; g.lineWidth = 12; g.strokeRect(6, 6, 500, 244);
    return toTex(c, false);
  });
}

/** Iron railing with spear tips (alpha). One tile = 2 m wide, full railing height. */
export function railingTex() {
  return cached('railing', () => {
    const [c, g] = canvas(256, 256);
    g.clearRect(0, 0, 256, 256);
    g.fillStyle = '#1d1f1f';
    g.fillRect(0, 26, 256, 8); g.fillRect(0, 230, 256, 10);    // top and bottom rails
    for (let i = 0; i < 16; i++) {
      const x = i * 16 + 6;
      g.fillRect(x, 10, 4, 240);
      g.fillStyle = '#b08d3c';                                   // gilded spear tip
      g.beginPath(); g.moveTo(x - 3, 12); g.lineTo(x + 2, 0); g.lineTo(x + 7, 12); g.closePath(); g.fill();
      g.fillStyle = '#1d1f1f';
    }
    const t = toTex(c);
    t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  });
}

/** Stone jali (lattice) screen, dark gaps. One tile = 1.2 m. */
export function jaliTex() {
  return cached('jali', () => {
    const [c, g] = canvas(128, 128);
    g.fillStyle = '#c7a37c'; g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#2b2420';
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const cx = x * 32 + 16, cy = y * 32 + 16;
      g.beginPath(); g.moveTo(cx, cy - 11); g.lineTo(cx + 11, cy); g.lineTo(cx, cy + 11); g.lineTo(cx - 11, cy); g.closePath(); g.fill();
    }
    return toTex(c);
  });
}
