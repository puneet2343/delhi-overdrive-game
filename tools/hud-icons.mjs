// HUD weapon icons in one style: clean white silhouettes with a little tonal form inside (dark parts of the
// gun - grip, magazine, rails - a shade greyer), trimmed and centred on the same canvas, for the weapon wheel and
// the top-right weapon panel. Reads the gun renders in public/assets/icons/<id>.png (tools/gun-icons.mjs +
// gun-icons-alpha.py) and the drawn SVGs below (fists, grenade); writes public/assets/icons/hud/<id>.png.
//   node tools/hud-icons.mjs
import fs from 'node:fs'; import path from 'node:path'; import sharp from 'sharp';
const SRC = 'public/assets/icons', OUT = path.join(SRC, 'hud');
fs.mkdirSync(OUT, { recursive: true });
const W = 480, H = 200, PAD = 10;

// Drawn silhouettes (white, with grooves cut out so they read like the gun renders).
const SVG = {
  // clenched fist from the front: four curled fingers (middle knuckle line across them), the thumb folded over
  // the index and middle fingers, the back of the hand and the wrist below
  fists: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 170 160"><defs><mask id="m"><rect width="170" height="160" fill="#fff"/>
    <g fill="none" stroke="#000" stroke-width="3.4" stroke-linecap="round">
      <path d="M61 30v42"/><path d="M88 26v44"/><path d="M114 32v40"/>
      <path d="M38 58c6 3 14 3 21 0"/><path d="M63 54c7 3 16 3 23 0"/><path d="M90 56c7 3 15 3 22 0"/><path d="M116 62c6 2 12 2 17 0"/>
      <path d="M22 92c16-12 40-20 70-22"/><path d="M92 70c4 6 4 12 0 16"/><path d="M30 106c4-8 12-14 24-18 14-4 30-6 40-12"/></g></mask></defs>
    <g mask="url(#m)" fill="#fff">
      <path d="M34 50c0-13 6-20 15-20s12 5 12 5c1-8 7-13 15-13s13 4 13 4c2-6 8-9 14-9 9 0 14 7 14 16 3-3 7-4 11-3 8 2 11 9 11 18v46c0 20-10 32-26 37l-2 26H50l-3-24c-16-6-26-18-27-34-1-12 4-22 14-28z"/>
    <path d="M18 104c-2-12 6-22 20-28 18-8 40-10 54-8 8 1 10 9 4 13-10 6-26 8-40 12-12 3-22 10-26 18-3 6-10 5-12-7z"/>
    </g>
  </svg>`,
  // pineapple frag grenade, fuse up, lever (spoon) down the right side, pull ring on the left
  grenade: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 150"><defs><mask id="m"><rect width="240" height="150" fill="#fff"/>
    <g fill="none" stroke="#000" stroke-width="3" stroke-linecap="round">
      <path d="M86 66c22 4 46 4 68 0"/><path d="M80 90c26 5 54 5 80 0"/><path d="M84 114c22 4 50 4 72 0"/>
      <path d="M104 46c-6 26-6 58 2 90"/><path d="M136 46c6 26 6 58-2 90"/><path d="M120 44v94"/></g>
    <circle cx="74" cy="34" r="9" fill="#000"/></mask></defs>
    <g mask="url(#m)" fill="#fff">
      <ellipse cx="120" cy="92" rx="44" ry="50"/>
      <rect x="104" y="22" width="32" height="26" rx="4"/>
      <rect x="98" y="14" width="44" height="12" rx="3"/>
      <path d="M140 18h10c6 0 9 4 9 9l-4 72c0 5-3 8-7 8h-2l4-74c0-3-2-5-5-5h-5z"/>
      <circle cx="74" cy="34" r="16"/>
      <path d="M86 26l14-2v6l-13 4z"/>
    </g></svg>`,
  // C4 sticky bomb: a block of explosive with two tape bands, a detonator with an antenna, wires into the block
  sticky: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 150"><defs><mask id="m"><rect width="240" height="150" fill="#fff"/>
    <g fill="#000"><rect x="62" y="58" width="3" height="66"/><rect x="80" y="58" width="3" height="66"/><rect x="156" y="58" width="3" height="66"/><rect x="174" y="58" width="3" height="66"/>
      <circle cx="132" cy="47" r="3.6"/><rect x="106" y="43" width="16" height="3" rx="1.5"/></g>
    <path d="M24 108h192" stroke="#000" stroke-width="2.4" opacity=".5"/></mask></defs>
    <g mask="url(#m)" fill="#fff"><rect x="18" y="58" width="204" height="66" rx="5"/><rect x="98" y="36" width="46" height="22" rx="3"/></g>
    <g fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"><path d="M138 38l18-30"/><path d="M100 46c-26-8-48-2-60 12"/><path d="M142 48c24-6 44 0 56 10"/></g>
    <circle cx="157" cy="7" r="4.5" fill="#fff"/></svg>`,
};

async function silhouette(id) {
  let img;
  if (SVG[id]) img = sharp(Buffer.from(SVG[id]), { density: 300 }).resize({ width: W * 2, height: H * 2, fit: 'inside' });
  else img = sharp(path.join(SRC, `${id}.png`)).resize({ width: W * 2, height: H * 2, fit: 'inside', kernel: 'lanczos3' });
  const { data, info } = await img.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const n = info.width * info.height, out = Buffer.alloc(n * 4);
  // tonal form: brightness of the render mapped into a narrow band near white (keeps parts readable, never grey)
  let lo = 255, hi = 0;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] > 200) { const l = 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2]; lo = Math.min(lo, l); hi = Math.max(hi, l); }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < n; i++) {
    const a = data[i * 4 + 3];
    const l = 0.3 * data[i * 4] + 0.59 * data[i * 4 + 1] + 0.11 * data[i * 4 + 2];
    const v = SVG[id] ? 255 : Math.round(255 * (0.74 + 0.26 * Math.pow((l - lo) / span, 0.7)));
    out[i * 4] = v; out[i * 4 + 1] = v; out[i * 4 + 2] = v;
    // soft matte edge: renders have a fringe of half-alpha pixels; firm it up a little
    out[i * 4 + 3] = Math.max(0, Math.min(255, Math.round((a - 24) * 1.15)));
  }
  if (!SVG[id]) {   // keep only pieces at least 4 % the size of the biggest one
    const Wd = info.width, Hd = info.height, lab = new Int32Array(n).fill(-1), sizes = [];
    for (let i = 0; i < n; i++) {
      if (out[i * 4 + 3] < 40 || lab[i] >= 0) continue;
      const id2 = sizes.length, st = [i]; lab[i] = id2; let c = 0;
      while (st.length) { const j = st.pop(); c++; const x = j % Wd, y = (j / Wd) | 0;
        for (const k of [x > 0 ? j - 1 : -1, x < Wd - 1 ? j + 1 : -1, y > 0 ? j - Wd : -1, y < Hd - 1 ? j + Wd : -1])
          if (k >= 0 && lab[k] < 0 && out[k * 4 + 3] >= 40) { lab[k] = id2; st.push(k); } }
      sizes.push(c);
    }
    const big = Math.max(...sizes);
    for (let i = 0; i < n; i++) if (lab[i] >= 0 ? sizes[lab[i]] < big * 0.04 : out[i * 4 + 3] > 0 && out[i * 4 + 3] < 40 && false) out[i * 4 + 3] = 0;
  }
  const trimmed = await sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } }).trim({ threshold: 1 }).png().toBuffer();
  const fit = await sharp(trimmed).resize({ width: W - PAD * 2, height: H - PAD * 2, fit: 'inside', kernel: 'lanczos3' }).png().toBuffer();
  await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: fit, gravity: 'center' }]).png({ compressionLevel: 9 }).toFile(path.join(OUT, `${id}.png`));
  return id;
}

const ids = [...Object.keys(SVG), ...fs.readdirSync(SRC).filter((f) => f.endsWith('.png') && !SVG[f.replace('.png', '')]).map((f) => f.replace('.png', ''))];
console.log('wrote', (await Promise.all(ids.map(silhouette))).join(', '));
