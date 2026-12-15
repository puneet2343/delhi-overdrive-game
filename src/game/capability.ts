/* What this browser and computer can do for 3D graphics, found out honestly:
   - WebGL 2 / WebGL 1: can a context be made at all?
   - the same with failIfMajorPerformanceCaveat: browsers refuse that one when they would draw in software
     (graphics acceleration off, GPU blocked) - the most reliable signal a web page gets;
   - WebGPU: is an adapter offered, and is it the software fallback one;
   - limits the game uses (largest texture, MSAA samples, anisotropic filtering, float render targets);
   - the renderer name where the browser shows it (a hint only: it may be hidden or generic);
   - screen size, device pixel ratio and logical CPU cores.
   No VRAM or exact GPU model is claimed: browsers do not expose them. It is sent only with
   the player stats, and only if the player agreed (src/telemetry.ts).
   The frame-time benchmark that picks a profile runs later, on the real city (game.benchmark). */

export type Accel = 'hardware' | 'software' | 'unknown';

export interface Capabilities {
  webgl2: boolean;
  webgl1: boolean;
  /** a context could be made that the game can draw with */
  contextOk: boolean;
  /** 'available' | 'unavailable' | 'fallback' (software adapter) | 'unsupported' (no navigator.gpu) */
  webgpu: 'available' | 'unavailable' | 'fallback' | 'unsupported';
  /** the browser refused a context without a "major performance caveat" (software rendering) */
  perfCaveat: boolean;
  accel: Accel;
  /** why accel was judged that way, in plain words */
  accelWhy: string;
  renderer: string;
  vendor: string;
  maxTexture: number;
  maxSamples: number;
  maxAniso: number;
  floatTargets: boolean;
  compressed: string[];
  dpr: number;
  screenW: number; screenH: number;
  viewW: number; viewH: number;
  cores: number;
  mobile: boolean;
  /** test switches (?gfxfail / ?gpusw): this is a simulated result */
  simulated?: string;
}

function tryContext(kind: 'webgl2' | 'webgl', caveat: boolean): WebGLRenderingContext | WebGL2RenderingContext | null {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    return c.getContext(kind, { failIfMajorPerformanceCaveat: caveat, powerPreference: 'high-performance', antialias: false }) as WebGLRenderingContext | null;
  } catch { return null; }
}
function release(gl: WebGLRenderingContext | null) {
  try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* ignore */ }
}

export async function detectCapabilities(): Promise<Capabilities> {
  const q = typeof location !== 'undefined' ? location.search : '';
  const mobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
  const cap: Capabilities = {
    webgl2: false, webgl1: false, contextOk: false, webgpu: 'unsupported', perfCaveat: false, accel: 'unknown', accelWhy: '',
    renderer: '', vendor: '', maxTexture: 0, maxSamples: 0, maxAniso: 1, floatTargets: false, compressed: [],
    dpr: devicePixelRatio || 1, screenW: screen.width, screenH: screen.height, viewW: innerWidth, viewH: innerHeight,
    cores: navigator.hardwareConcurrency || 0, mobile,
  };

  // ---- WebGL: plain context first (can the game run at all), then the "no performance caveat" one
  const gl2 = tryContext('webgl2', false) as WebGL2RenderingContext | null;
  const gl1 = gl2 ? null : tryContext('webgl', false);
  const gl = gl2 ?? gl1;
  cap.webgl2 = !!gl2;
  cap.webgl1 = !!gl1 || (!!gl2 && !!tryContextRelease('webgl'));
  if (gl) {
    cap.contextOk = !gl.isContextLost();
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      cap.renderer = String((dbg && gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || '');
      cap.vendor = String((dbg && gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL)) || gl.getParameter(gl.VENDOR) || '');
    } catch { /* hidden */ }
    cap.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
    if (gl2) cap.maxSamples = gl2.getParameter(gl2.MAX_SAMPLES) || 0;
    const an = gl.getExtension('EXT_texture_filter_anisotropic');
    if (an) cap.maxAniso = gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT) || 1;
    cap.floatTargets = !!(gl2 ? gl2.getExtension('EXT_color_buffer_float') : gl.getExtension('EXT_color_buffer_half_float'));
    const comp: [string, string][] = [['WEBGL_compressed_texture_s3tc', 'S3TC'], ['WEBGL_compressed_texture_etc', 'ETC2'], ['WEBGL_compressed_texture_astc', 'ASTC'], ['EXT_texture_compression_bptc', 'BPTC']];
    for (const [ext, name] of comp) if (gl.getExtension(ext)) cap.compressed.push(name);
  }
  release(gl);

  const strict = cap.contextOk ? tryContext(cap.webgl2 ? 'webgl2' : 'webgl', true) : null;
  cap.perfCaveat = cap.contextOk && !strict;
  release(strict);

  // ---- WebGPU (reported only: the game draws with WebGL)
  type Adapter = { info?: { isFallbackAdapter?: boolean }; isFallbackAdapter?: boolean };
  const nav = navigator as unknown as { gpu?: { requestAdapter(o?: unknown): Promise<Adapter | null> } };
  if (nav.gpu) {
    try {
      const ad = await Promise.race([nav.gpu.requestAdapter({ powerPreference: 'high-performance' }), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
      cap.webgpu = !ad ? 'unavailable' : (ad.info?.isFallbackAdapter || ad.isFallbackAdapter) ? 'fallback' : 'available';
    } catch { cap.webgpu = 'unavailable'; }
  }

  // ---- hardware or software? Signals in order of trust
  const swName = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen/i.test(cap.renderer);
  if (!cap.contextOk) { cap.accel = 'unknown'; cap.accelWhy = 'No WebGL context could be created.'; }
  else if (cap.perfCaveat) { cap.accel = 'software'; cap.accelWhy = 'The browser reports a major performance caveat: it would draw in software, not on the graphics card.'; }
  else if (swName) { cap.accel = 'software'; cap.accelWhy = `The browser names a software renderer (${short(cap.renderer)}).`; }
  else if (cap.webgpu === 'fallback') { cap.accel = 'unknown'; cap.accelWhy = 'WebGPU only offers its software fallback adapter; WebGL looks accelerated.'; }
  else { cap.accel = 'hardware'; cap.accelWhy = 'The browser created an accelerated WebGL context.'; }

  // ---- test switches, so the warning and the error screens can be checked on any machine
  if (/[?&]gfxfail\b/.test(q)) { cap.contextOk = false; cap.webgl2 = cap.webgl1 = false; cap.accel = 'unknown'; cap.accelWhy = 'Simulated: context creation failed (?gfxfail).'; cap.simulated = 'gfxfail'; }
  else if (/[?&]gpusw\b/.test(q)) { cap.accel = 'software'; cap.perfCaveat = true; cap.accelWhy = 'Simulated: software rendering (?gpusw).'; cap.simulated = 'gpusw'; }
  else if (/[?&]nowebgpu\b/.test(q)) { cap.webgpu = 'unsupported'; cap.simulated = 'nowebgpu'; }
  return cap;
}

function tryContextRelease(kind: 'webgl'): boolean {
  const g = tryContext(kind, false); const ok = !!g; release(g); return ok;
}

/** a short GPU name for the screen ("ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 ...)" -> "Intel UHD Graphics 770") */
export function short(r: string) {
  const m = /ANGLE \(([^,]+),\s*([^,(]+?)(?:\s*\(0x[0-9a-f]+\))?\s*(?:Direct3D|OpenGL|Vulkan|Metal|,|\))/i.exec(r);
  let s = m ? m[2] : r;
  s = s.replace(/\(R\)|\(TM\)|Corporation|\/PCIe\/SSE2/gi, '').replace(/\s+/g, ' ').trim();
  return s || 'Not shown by the browser';
}

/** which browser, for the right set of instructions (only the family; nothing is stored or sent) */
export function browserFamily(): 'chrome' | 'edge' | 'firefox' | 'safari' | 'opera' | 'other' {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'edge';
  if (/OPR\//.test(ua)) return 'opera';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Chrome\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua)) return 'safari';
  return 'other';
}

export const ACCEL_STEPS: Record<ReturnType<typeof browserFamily>, { name: string; steps: string[] }> = {
  chrome: { name: 'Google Chrome', steps: ['Open the ⋮ menu → Settings.', 'Go to System.', 'Turn on "Use graphics acceleration when available".', 'Press Relaunch.'] },
  edge: { name: 'Microsoft Edge', steps: ['Open the … menu → Settings.', 'Go to System and performance → System.', 'Turn on "Use graphics acceleration when available".', 'Press Restart.'] },
  opera: { name: 'Opera', steps: ['Open Settings → Advanced → Browser.', 'Under System, turn on "Use graphics acceleration when available".', 'Restart Opera.'] },
  firefox: { name: 'Mozilla Firefox', steps: ['Open the ☰ menu → Settings → General.', 'Under Performance, untick "Use recommended performance settings".', 'Tick "Use hardware acceleration when available".', 'Restart Firefox.'] },
  safari: { name: 'Safari', steps: ['Safari draws with the graphics chip by default.', 'Update macOS / iOS to get the newest Safari.', 'Close other heavy tabs and apps, then reload.'] },
  other: { name: 'your browser', steps: ['Open the browser\'s settings and search for "hardware acceleration" or "graphics acceleration".', 'Turn it on.', 'Restart the browser.'] },
};
