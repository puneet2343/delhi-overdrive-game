/* Graphics settings: four profiles (Low / Medium / High / Ultra) and every single option the player can change.
   Each option here is read by the renderer (game.applyGraphics): nothing on this list is decoration.
   Saved in the browser (localStorage) and used again on the next visit. */

export type PresetName = 'low' | 'medium' | 'high' | 'ultra';
export type Preset = PresetName | 'custom';

export type AA = 'off' | 'fxaa' | 'smaa' | 'msaa';
export type Level = 0 | 1 | 2 | 3;   // off/low, medium, high, ultra (meaning per option, see OPTIONS)

export interface Graphics {
  preset: Preset;
  /** render resolution as a share of the display's own (window size x device pixel ratio) */
  renderScale: number;
  /** lower the resolution by itself when frames get slow, raise it back when there is room */
  dynamicRes: boolean;
  /** 0 = as fast as the display refreshes */
  fpsLimit: 0 | 30 | 60 | 120;
  /** textures: 0 = max 1024 px, anisotropic 1x; 1 = 2048 px, 4x; 2 = full size, 8x; 3 = full size, 16x */
  textures: Level;
  /** sun shadows: 0 off, 1 = 1024 px, 2 = 2048, 3 = 4096 */
  shadows: Level;
  /** how far from the player sun shadows reach, metres (half the side of the shadow box) */
  shadowDist: number;
  aa: AA;
  /** ambient occlusion (contact shadows in corners and under cars): 0 off, 1 half resolution, 2 full resolution */
  ao: 0 | 1 | 2;
  /** 1 = the sky (drawn once, free), 2 = live reflections of the street on cars and glass (re-drawn a slice per frame) */
  reflections: 1 | 2;
  /** 0 = off (plain image), 1 = colour grade + vignette, 2 = + bloom on bright lights (cinematic) */
  post: 0 | 1 | 2;
  /** level of detail: how far cars and people keep their detailed versions (0 = nearest switch, 3 = farthest) */
  lod: Level;
  /** view distance: camera far plane, fog and how far small things are drawn (0 = shortest, 3 = farthest) */
  viewDist: Level;
  /** share of the normal number of people on foot (0.4 .. 1.4) */
  npcDensity: number;
  /** share of the normal number of cars on the road (0.4 .. 1.4) */
  trafficDensity: number;
  /** share of particles in smoke, sparks, blood, debris (0.3 .. 1) */
  effects: number;
}

export const PRESETS: Record<PresetName, Omit<Graphics, 'preset'>> = {
  low: { renderScale: 0.67, dynamicRes: true, fpsLimit: 60, textures: 0, shadows: 1, shadowDist: 32, aa: 'fxaa', ao: 0, reflections: 1, post: 1, lod: 0, viewDist: 0, npcDensity: 0.6, trafficDensity: 0.65, effects: 0.45 },
  medium: { renderScale: 0.85, dynamicRes: true, fpsLimit: 60, textures: 1, shadows: 1, shadowDist: 48, aa: 'fxaa', ao: 0, reflections: 1, post: 1, lod: 1, viewDist: 1, npcDensity: 0.85, trafficDensity: 0.85, effects: 0.7 },
  high: { renderScale: 1, dynamicRes: true, fpsLimit: 0, textures: 2, shadows: 2, shadowDist: 60, aa: 'smaa', ao: 1, reflections: 1, post: 2, lod: 2, viewDist: 2, npcDensity: 1, trafficDensity: 1, effects: 1 },
  ultra: { renderScale: 1, dynamicRes: false, fpsLimit: 0, textures: 3, shadows: 3, shadowDist: 80, aa: 'msaa', ao: 2, reflections: 2, post: 2, lod: 3, viewDist: 3, npcDensity: 1.2, trafficDensity: 1.15, effects: 1 },
};

export const PRESET_INFO: Record<PresetName, { label: string; text: string }> = {
  low: { label: 'Low', text: 'For older laptops and phones. Lower render resolution, light shadows close to you, smaller textures, FXAA edges, shorter view distance and a quieter city. Keeps the game smooth first.' },
  medium: { label: 'Medium', text: 'Balanced. Near-native resolution, medium shadows and textures, edge smoothing and a light colour grade. A good fit for most laptops with built-in graphics.' },
  high: { label: 'High', text: 'Full resolution, sharp textures and 2K shadows, ambient occlusion in corners and under cars, SMAA edges and soft bloom on bright lights.' },
  ultra: { label: 'Ultra', text: 'Everything at its best: 4K shadow map reaching further, full-resolution ambient occlusion, MSAA, live city reflections on cars and glass, farthest view and a busier city. Needs a strong graphics card.' },
};

export const PRESET_ORDER: PresetName[] = ['low', 'medium', 'high', 'ultra'];

export function presetSettings(p: PresetName): Graphics { return { preset: p, ...PRESETS[p] }; }

/** Which preset (if any) these settings are exactly. */
export function matchPreset(g: Graphics): Preset {
  for (const p of PRESET_ORDER) {
    const s = PRESETS[p] as unknown as Record<string, unknown>;
    if (Object.keys(s).every((k) => s[k] === (g as unknown as Record<string, unknown>)[k])) return p;
  }
  return 'custom';
}

/* ---------------------------------------------------------------- what each option is, for the settings screen */

export type OptionDef =
  | { key: keyof Graphics; label: string; help: string; kind: 'choice'; values: { v: unknown; label: string }[] }
  | { key: keyof Graphics; label: string; help: string; kind: 'toggle' };

export const OPTIONS: { group: string; items: OptionDef[] }[] = [
  {
    group: 'Display',
    items: [
      { key: 'renderScale', kind: 'choice', label: 'Render resolution', help: 'Share of your screen\'s own resolution the 3D view is drawn at. Lower is faster; the menus stay sharp.',
        values: [0.5, 0.6, 0.67, 0.75, 0.85, 1, 1.25, 1.5].map((v) => ({ v, label: `${Math.round(v * 100)}%` })) },
      { key: 'dynamicRes', kind: 'toggle', label: 'Dynamic resolution', help: 'Lowers the render resolution for a moment when frames get slow and raises it back when there is room. Keeps the frame rate steady.' },
      { key: 'fpsLimit', kind: 'choice', label: 'Frame rate limit', help: 'Caps how many frames are drawn each second. A cap saves battery and heat; "Display" draws one frame per screen refresh.',
        values: [{ v: 30, label: '30' }, { v: 60, label: '60' }, { v: 120, label: '120' }, { v: 0, label: 'Display' }] },
    ],
  },
  {
    group: 'Quality',
    items: [
      { key: 'textures', kind: 'choice', label: 'Texture quality', help: 'Largest texture size kept on the graphics card and texture sharpness at an angle (anisotropic filtering).',
        values: [{ v: 0, label: 'Low' }, { v: 1, label: 'Medium' }, { v: 2, label: 'High' }, { v: 3, label: 'Ultra' }] },
      { key: 'shadows', kind: 'choice', label: 'Shadow resolution', help: 'Size of the sun\'s shadow map. Higher gives crisper shadows.',
        values: [{ v: 0, label: 'Off' }, { v: 1, label: '1024' }, { v: 2, label: '2048' }, { v: 3, label: '4096' }] },
      { key: 'shadowDist', kind: 'choice', label: 'Shadow distance', help: 'How far from you things cast sun shadows.',
        values: [32, 48, 60, 80, 100].map((v) => ({ v, label: `${v} m` })) },
      { key: 'aa', kind: 'choice', label: 'Anti-aliasing', help: 'Smooths jagged edges. FXAA is cheapest, SMAA is sharper, MSAA is the cleanest and the most expensive.',
        values: [{ v: 'off', label: 'Off' }, { v: 'fxaa', label: 'FXAA' }, { v: 'smaa', label: 'SMAA' }, { v: 'msaa', label: 'MSAA 4x' }] },
      { key: 'ao', kind: 'choice', label: 'Ambient occlusion', help: 'Soft contact shadows in corners, under cars and where walls meet the ground.',
        values: [{ v: 0, label: 'Off' }, { v: 1, label: 'Half res' }, { v: 2, label: 'Full res' }] },
      { key: 'reflections', kind: 'choice', label: 'Reflections', help: 'Sky only, or live reflections of the street and buildings on car paint and glass (re-drawn a slice at a time).',
        values: [{ v: 1, label: 'Sky' }, { v: 2, label: 'Live city' }] },
      { key: 'post', kind: 'choice', label: 'Post-processing', help: 'Colour grade and vignette; Cinematic adds bloom around bright lights and the sun on chrome.',
        values: [{ v: 0, label: 'Off' }, { v: 1, label: 'Standard' }, { v: 2, label: 'Cinematic' }] },
    ],
  },
  {
    group: 'World',
    items: [
      { key: 'lod', kind: 'choice', label: 'Level of detail', help: 'How far away cars and people keep their detailed models before switching to lighter ones.',
        values: [{ v: 0, label: 'Low' }, { v: 1, label: 'Medium' }, { v: 2, label: 'High' }, { v: 3, label: 'Ultra' }] },
      { key: 'viewDist', kind: 'choice', label: 'View distance', help: 'How far you can see before the haze, and how far small street objects are drawn.',
        values: [{ v: 0, label: 'Near' }, { v: 1, label: 'Medium' }, { v: 2, label: 'Far' }, { v: 3, label: 'Farthest' }] },
      { key: 'npcDensity', kind: 'choice', label: 'Pedestrian density', help: 'How many people walk the streets around you.',
        values: [0.4, 0.6, 0.85, 1, 1.2, 1.4].map((v) => ({ v, label: `${Math.round(v * 100)}%` })) },
      { key: 'trafficDensity', kind: 'choice', label: 'Traffic density', help: 'How many cars, bikes and autos drive around you.',
        values: [0.4, 0.65, 0.85, 1, 1.15, 1.4].map((v) => ({ v, label: `${Math.round(v * 100)}%` })) },
      { key: 'effects', kind: 'choice', label: 'Effects quality', help: 'Amount of smoke, sparks, debris and blood particles.',
        values: [0.3, 0.45, 0.7, 1].map((v) => ({ v, label: v >= 1 ? 'Ultra' : v >= 0.7 ? 'High' : v >= 0.45 ? 'Medium' : 'Low' })) },
    ],
  },
];

/* ---------------------------------------------------------------- saving */

const KEY = 'delhi-overdrive.graphics.v2';
const OLD_KEY = 'delhi-overdrive.quality';

export function loadGraphics(): Graphics | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const g = JSON.parse(raw) as Partial<Graphics>;
      const base = PRESETS[(g.preset && g.preset !== 'custom' ? g.preset : 'medium') as PresetName];
      const out = { ...base, ...g } as Graphics;
      out.preset = matchPreset(out) === 'custom' ? 'custom' : matchPreset(out);
      return out;
    }
    // the old three-way setting (pause menu before this version): carry it over
    const q = localStorage.getItem(OLD_KEY);
    if (q === 'high') return presetSettings('high');
    if (q === 'balanced') return presetSettings('medium');
    if (q === 'performance') return presetSettings('low');
  } catch { /* storage off */ }
  return null;
}
export function saveGraphics(g: Graphics) {
  try { localStorage.setItem(KEY, JSON.stringify(g)); } catch { /* storage off */ }
}

/* ---------------------------------------------------------------- other settings (intro, HUD) */

export interface Prefs {
  /** the character introduction has been seen once (then it is skipped unless playIntro is on) */
  introSeen: boolean;
  playIntro: boolean;
  /** the graphics setup screen has been completed once */
  setupDone: boolean;
  showFps: boolean;
  /** controls guide on the right side of the screen while playing */
  guide: boolean;
  volume: number;
}
const PKEY = 'delhi-overdrive.prefs.v1';
export function loadPrefs(): Prefs {
  const d: Prefs = { introSeen: false, playIntro: false, setupDone: false, showFps: false, guide: true, volume: 0.8 };
  try { const raw = localStorage.getItem(PKEY); if (raw) return { ...d, ...JSON.parse(raw) }; } catch { /* storage off */ }
  return d;
}
export function savePrefs(p: Prefs) { try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch { /* storage off */ } }
