/** All sounds are synthesised with WebAudio (no downloaded audio files). */
export class Sound {
  ctx: AudioContext | null = null;
  master!: GainNode;
  muted = false;
  private engOsc!: OscillatorNode; private engGain!: GainNode; private engFilter!: BiquadFilterNode;
  private sirenOsc!: OscillatorNode; private sirenGain!: GainNode;
  private hornA!: OscillatorNode; private hornB!: OscillatorNode; private hornGain!: GainNode;
  private spinOsc: OscillatorNode | null = null; private spinGain: GainNode | null = null;
  /* richer engine (second harmonic + combustion rumble), tyre squeal, wind / road roar */
  private eng2!: OscillatorNode; private eng2Gain!: GainNode;
  private rumbleF!: BiquadFilterNode; private rumbleGain!: GainNode;
  private tyreF!: BiquadFilterNode; private tyreGain!: GainNode;
  private windF!: BiquadFilterNode; private windGain!: GainNode;
  private lastShifts = -1;

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    this.engOsc = ctx.createOscillator(); this.engOsc.type = 'sawtooth';
    this.engFilter = ctx.createBiquadFilter(); this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 400;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    this.engOsc.connect(this.engFilter).connect(this.engGain).connect(this.master);
    this.engOsc.start();
    this.eng2 = ctx.createOscillator(); this.eng2.type = 'square';
    this.eng2Gain = ctx.createGain(); this.eng2Gain.gain.value = 0;
    this.eng2.connect(this.eng2Gain).connect(this.engFilter);
    this.eng2.start();
    // one looping noise source feeds the rumble, the tyres and the wind, each through its own filter
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource(); noise.buffer = nb; noise.loop = true; noise.start();
    const chain = (type: BiquadFilterType, f: number, q: number) => {
      const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      noise.connect(fl).connect(g).connect(this.master);
      return [fl, g] as const;
    };
    [this.rumbleF, this.rumbleGain] = chain('lowpass', 160, 0.7);
    [this.tyreF, this.tyreGain] = chain('bandpass', 1100, 6);
    [this.windF, this.windGain] = chain('lowpass', 500, 0.5);

    this.sirenOsc = ctx.createOscillator(); this.sirenOsc.type = 'square';
    const sf = ctx.createBiquadFilter(); sf.type = 'lowpass'; sf.frequency.value = 1800;
    this.sirenGain = ctx.createGain(); this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(sf).connect(this.sirenGain).connect(this.master);
    this.sirenOsc.start();

    this.hornGain = ctx.createGain(); this.hornGain.gain.value = 0;
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 2200;
    hf.connect(this.hornGain).connect(this.master);
    this.hornA = ctx.createOscillator(); this.hornA.type = 'square'; this.hornA.frequency.value = 415;
    this.hornB = ctx.createOscillator(); this.hornB.type = 'square'; this.hornB.frequency.value = 523;
    this.hornA.connect(hf); this.hornB.connect(hf);
    this.hornA.start(); this.hornB.start();
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }

  /** Per-frame update. engine: 0..1 rpm feel (or -1 when on foot). siren: 0..1 loudness. */
  update(t: number, engine: number, kind: string, siren: number, horn: boolean, x?: { load: number; speed: number; slip: number; shifts: number }) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const base = kind === 'bus' || kind === 'truck' ? 38 : kind === 'auto' || kind === 'erick' ? 62 : kind === 'bike' ? 70 : kind === 'sport' ? 58 : 48;
    const on = engine >= 0;
    const e = Math.max(0, engine), load = x ? x.load : 0.5;
    // pitch follows the revs (falls on every upshift), the tone opens up under load
    this.engOsc.frequency.setTargetAtTime(base + e * base * 2.6, now, 0.05);
    this.eng2.frequency.setTargetAtTime((base + e * base * 2.6) * 2, now, 0.05);
    this.engFilter.frequency.setTargetAtTime(260 + e * 900 + load * 900, now, 0.08);
    const road = on && kind !== 'heli' && x;
    this.eng2Gain.gain.setTargetAtTime(road ? 0.25 + 0.35 * load : 0, now, 0.08);
    this.rumbleF.frequency.setTargetAtTime(90 + e * 260, now, 0.08);
    this.rumbleGain.gain.setTargetAtTime(road ? (0.04 + 0.1 * load) * (0.6 + e) : 0, now, 0.1);
    const v = x ? Math.abs(x.speed) : 0;
    // tyres: squeal while sliding; wind and road roar grow with the square of speed
    this.tyreF.frequency.setTargetAtTime(900 + Math.min(600, v * 12), now, 0.1);
    this.tyreGain.gain.setTargetAtTime(road && v > 3 ? 0.13 * Math.min(1, x!.slip) : 0, now, 0.06);
    this.windF.frequency.setTargetAtTime(350 + Math.min(1500, v * 25), now, 0.2);
    this.windGain.gain.setTargetAtTime(road ? Math.min(0.22, 0.00009 * v * v) : 0, now, 0.25);
    // a gear change: a soft clunk through the car
    if (road && this.lastShifts >= 0 && x!.shifts !== this.lastShifts && v > 2) this.burst(0.07, 140, 0.05, 'lowpass');
    this.lastShifts = road ? x!.shifts : -1;
    if (kind === 'heli') {   // rotor: low drone chopped by the blades (about 26 blade passes a second at full speed)
      const chop = 0.55 + 0.45 * Math.max(0, Math.sin(t * Math.PI * 2 * 13 * Math.max(0.05, engine)));
      this.engOsc.frequency.setTargetAtTime(30 + engine * 34, now, 0.1);
      this.engFilter.frequency.setTargetAtTime(220 + engine * 380, now, 0.1);
      this.engGain.gain.setTargetAtTime(on ? 0.16 * engine * chop : 0, now, 0.01);
    } else this.engGain.gain.setTargetAtTime(on ? (kind === 'erick' ? 0.03 : 0.11) : 0, now, 0.15);
    const wail = Math.sin(t * Math.PI * 1.6) > 0 ? 760 : 980;
    this.sirenOsc.frequency.setTargetAtTime(wail, now, 0.03);
    this.sirenGain.gain.setTargetAtTime(siren * 0.06, now, 0.2);
    this.hornGain.gain.setTargetAtTime(horn ? 0.09 : 0, now, 0.02);
  }

  crash(strength: number) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * 0.35);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.5);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const g = ctx.createGain(); g.gain.value = Math.min(0.6, 0.1 + strength * 0.03);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 900;
    src.connect(f).connect(g).connect(this.master);
    src.start();
  }

  beep(freq = 880, dur = 0.12) {
    if (!this.ctx || this.muted) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.frequency.value = freq; g.gain.value = 0.08;
    o.connect(g).connect(this.master);
    o.start(); o.stop(this.ctx.currentTime + dur);
  }

  private noise(secs: number, decay: number) {
    const ctx = this.ctx!, len = Math.floor(ctx.sampleRate * secs);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    const src = ctx.createBufferSource(); src.buffer = buf; return src;
  }

  /* ---------------------------------------------------------------- gunfire
   * Every shot is built from layers: the supersonic crack (bright noise), the muzzle blast (low noise body), the
   * boom (a falling low tone you feel), the action cycling (slide / bolt click just after) and the echo off the
   * buildings (a shared reverb: long slap-back echoes outside, a short dense room inside). Far shots arrive late
   * (sound travels 343 m/s), duller and with more echo than direct sound. All guns go through one compressor:
   * punchy, never clipping, even with the minigun. Noise comes from one cached buffer (no new buffers per shot). */
  private gunBus: GainNode | null = null;
  private verbOut!: ConvolverNode; private verbIn!: ConvolverNode; private sendOut!: GainNode; private sendIn!: GainNode;
  private white: AudioBuffer | null = null;
  /** inside a building (Parliament halls): short room echo instead of the street's slap-back */
  indoor = false;
  private voices = 0;
  private gunChain() {
    if (this.gunBus || !this.ctx) return;
    const ctx = this.ctx, sr = ctx.sampleRate;
    const w = ctx.createBuffer(1, sr * 2, sr), d = w.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.white = w;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 8; comp.ratio.value = 5; comp.attack.value = 0.002; comp.release.value = 0.12;
    const make = ctx.createGain(); make.gain.value = 1.25;
    this.gunBus = ctx.createGain(); this.gunBus.gain.value = 1;
    this.gunBus.connect(comp).connect(make).connect(this.master);
    // impulse responses: outside = a few discrete echoes off far walls plus a long thin tail; inside = dense, short
    const ir = (secs: number, echoes: number[], decay: number, density: number) => {
      const n = Math.floor(sr * secs), b = ctx.createBuffer(2, n, sr);
      for (let c = 0; c < 2; c++) {
        const ch = b.getChannelData(c);
        for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay) * density * (Math.random() < 0.5 ? 1 : 0.4);
        for (const e of echoes) {   // each echo a short smeared burst, a little different left / right
          const at = Math.floor((e + (c ? 0.011 : 0)) * sr), amp = 0.55 * Math.pow(1 - e / secs, 1.5);
          for (let k = 0; k < sr * 0.03 && at + k < n; k++) ch[at + k] += (Math.random() * 2 - 1) * amp * Math.pow(1 - k / (sr * 0.03), 2);
        }
      }
      return b;
    };
    this.verbOut = ctx.createConvolver(); this.verbOut.buffer = ir(2.2, [0.07, 0.16, 0.29, 0.46, 0.72], 3.2, 0.12);
    this.verbIn = ctx.createConvolver(); this.verbIn.buffer = ir(0.9, [0.018, 0.034, 0.05], 2.2, 0.5);
    const lo = ctx.createBiquadFilter(); lo.type = 'lowpass'; lo.frequency.value = 3200;   // walls swallow the highs
    this.sendOut = ctx.createGain(); this.sendIn = ctx.createGain(); this.sendIn.gain.value = 0;
    this.sendOut.connect(this.verbOut).connect(lo); this.sendIn.connect(this.verbIn).connect(lo);
    lo.connect(comp);
  }
  /** a noise layer: filtered, with a fast attack and an exponential fall, started at `at` */
  private layer(out: AudioNode, at: number, type: BiquadFilterType, f: number, q: number, gain: number, dur: number, rate = 1) {
    const ctx = this.ctx!, src = ctx.createBufferSource();
    src.buffer = this.white; src.playbackRate.value = rate;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(fl).connect(g).connect(out);
    src.start(at, Math.random() * 1.5); src.stop(at + dur + 0.02);
    return src;
  }
  /** a falling tone (the boom you feel in the chest, a metal ring) */
  private tone(out: AudioNode, at: number, f0: number, f1: number, gain: number, dur: number, type: OscillatorType = 'sine') {
    const ctx = this.ctx!, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), at + dur);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(out); o.start(at); o.stop(at + dur + 0.02);
    return o;
  }
  /** where a sound plays from: pan, distance falloff + delay, duller from far / behind, echo send */
  private place(pan: number, dist: number, behind: boolean, wet: number) {
    const ctx = this.ctx!, now = ctx.currentTime;
    const at = now + Math.min(0.45, dist / 343);
    const out = ctx.createStereoPanner(); out.pan.value = Math.max(-1, Math.min(1, pan));
    const fl = ctx.createBiquadFilter(); fl.type = 'lowpass';
    fl.frequency.value = Math.max(700, 16000 * Math.exp(-dist / 90)) * (behind ? 0.45 : 1);
    const g = ctx.createGain(); g.gain.value = 1 / (1 + dist / 18);
    out.connect(fl).connect(g).connect(this.gunBus!);
    // echo: more of it from far away (you mostly hear the city answering), much more indoors
    const send = ctx.createGain(); send.gain.value = wet * (0.5 + Math.min(1.5, dist / 60)) * g.gain.value;
    g.connect(send).connect(this.indoor ? this.sendIn : this.sendOut);
    return { out, at };
  }

  /** A gunshot. pan -1 left .. 1 right, dist in metres, behind = from behind the camera (duller, so you can tell). */
  shot(kind: string, pan = 0, dist = 0, behind = false) {
    if (!this.ctx || this.muted) return;
    this.gunChain();
    const G = GUN[kind] ?? GUN.pistol;
    // the minigun at full rate: skip the extra layers when too many shots overlap (keeps the browser light)
    const busy = this.voices > 14;
    const { out, at } = this.place(pan, dist, behind, G.wet);
    const v = 1 + (Math.random() - 0.5) * 0.08;   // every shot a hair different (no machine-gun "sample" feel)
    this.layer(out, at, 'highpass', G.crack[0] * v, 0.7, G.crack[1], G.crack[2], v);
    this.layer(out, at, 'lowpass', G.body[0] * v, 0.8, G.body[1], G.body[2], v);
    const o = this.tone(out, at, G.boom[0] * v, G.boom[1], G.boom[2], G.boom[3]);
    if (G.mech && !busy && dist < 40) this.layer(out, at + G.mech[0], 'bandpass', G.mech[1], 3, G.mech[2], 0.03);
    if (kind === 'rpg') {   // the rocket motor: a rushing hiss that sweeps up as it leaves
      const src = this.layer(out, at, 'bandpass', 900, 1.2, 0.5, 0.9);
      void src;
      const s2 = this.ctx.createBufferSource(); s2.buffer = this.white;
      const f2 = this.ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.Q.value = 2; f2.frequency.setValueAtTime(700, at); f2.frequency.exponentialRampToValueAtTime(2600, at + 0.6);
      const g2 = this.ctx.createGain(); g2.gain.setValueAtTime(0.35, at); g2.gain.exponentialRampToValueAtTime(0.0001, at + 0.8);
      s2.connect(f2).connect(g2).connect(out); s2.start(at); s2.stop(at + 0.85);
    }
    // counted down by the clock, not by the sound ending (a suspended page never ends a sound)
    this.voices++;
    setTimeout(() => { this.voices = Math.max(0, this.voices - 1); }, (Math.min(0.45, dist / 343) + G.boom[3]) * 1000 + 60);
    void o;
  }
  /** A bullet striking something: a different sound per material (and now and then a ricochet whine). */
  impact(mat: string, pan = 0, dist = 0, power = 1) {
    if (!this.ctx || this.muted || dist > 70 || this.voices > 20) return;
    this.gunChain();
    const { out, at } = this.place(pan, dist, false, 0.25);
    const k = Math.min(1.5, 0.6 + power * 0.4);
    switch (mat) {
      case 'metal':   // clang: a hard tick and two ringing partials
        this.layer(out, at, 'bandpass', 3600, 1.5, 0.35 * k, 0.04);
        this.tone(out, at, 1600 + Math.random() * 900, 1500, 0.09 * k, 0.22, 'triangle');
        this.tone(out, at, 3100 + Math.random() * 1400, 2900, 0.05 * k, 0.16);
        break;
      case 'glass':
        this.layer(out, at, 'highpass', 4200, 1, 0.3 * k, 0.12);
        this.tone(out, at, 5200 + Math.random() * 1500, 5000, 0.04 * k, 0.12);
        break;
      case 'wood': this.layer(out, at, 'bandpass', 650, 2.2, 0.5 * k, 0.07); this.layer(out, at, 'bandpass', 1900, 2, 0.15 * k, 0.03); break;
      case 'soil': this.layer(out, at, 'lowpass', 420, 0.8, 0.5 * k, 0.1); break;
      case 'tyre': this.layer(out, at, 'lowpass', 600, 0.8, 0.35 * k, 0.06); break;
      case 'asphalt': this.layer(out, at, 'bandpass', 1300, 1.2, 0.4 * k, 0.05); this.layer(out, at, 'lowpass', 260, 0.8, 0.25 * k, 0.06); break;
      default: this.layer(out, at, 'bandpass', 2000, 1.1, 0.42 * k, 0.05); this.layer(out, at, 'lowpass', 300, 0.8, 0.25 * k, 0.06); break;   // concrete / stone
    }
    // ricochet: a bullet glancing off a hard surface whines away
    if ((mat === 'concrete' || mat === 'metal' || mat === 'asphalt') && Math.random() < 0.18 && dist < 45) {
      const f0 = 2600 + Math.random() * 1600;
      this.tone(out, at + 0.01, f0, f0 * 0.38, 0.05, 0.32 + Math.random() * 0.2);
    }
  }
  /** a spent case landing: brass rings, a shotgun hull thuds */
  casing(hull = false, k = 1) {
    if (!this.ctx || this.muted) return;
    this.gunChain();
    const ctx = this.ctx, at = ctx.currentTime;
    if (hull) { this.layer(this.gunBus!, at, 'bandpass', 1100, 1.5, 0.12 * k, 0.05); return; }
    const f = 3800 + Math.random() * 2200;
    this.tone(this.gunBus!, at, f, f * 0.98, 0.03 * k, 0.09);
    this.tone(this.gunBus!, at, f * 1.53, f * 1.5, 0.015 * k, 0.06);
  }
  /** Minigun barrels: a rising electric whine while they spin (0 = off). */
  spin(on: number) {
    if (!this.ctx) return;
    const ctx = this.ctx, now = ctx.currentTime;
    if (!this.spinOsc) {
      if (on <= 0) return;
      this.spinOsc = ctx.createOscillator(); this.spinOsc.type = 'sawtooth';
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 1.4;
      this.spinGain = ctx.createGain(); this.spinGain.gain.value = 0;
      this.spinOsc.connect(f).connect(this.spinGain).connect(this.master); this.spinOsc.start();
    }
    this.spinOsc.frequency.setTargetAtTime(60 + on * 260, now, 0.05);
    this.spinGain!.gain.setTargetAtTime(this.muted ? 0 : on * 0.07, now, 0.05);
  }

  /** A bullet passing close by: a short crack-whizz from the side it passed. */
  whiz(pan = 0) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const out = ctx.createStereoPanner(); out.pan.value = Math.max(-1, Math.min(1, pan)); out.connect(this.master);
    const n = this.noise(0.16, 6);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.5;
    f.frequency.setValueAtTime(4200, now); f.frequency.exponentialRampToValueAtTime(1100, now + 0.14);
    const g = ctx.createGain(); g.gain.value = 0.55;
    n.connect(f).connect(g).connect(out); n.start();
  }

  /** Explosion, quieter with distance. */
  boom(dist: number) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime, k = Math.max(0.08, 1 - dist / 400);
    const n = this.noise(2.2, 2.2);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(1400, now); f.frequency.exponentialRampToValueAtTime(120, now + 1.8);
    const g = ctx.createGain(); g.gain.value = 0.9 * k;
    n.connect(f).connect(g).connect(this.master); n.start();
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.frequency.setValueAtTime(70, now); o.frequency.exponentialRampToValueAtTime(25, now + 0.8);
    og.gain.setValueAtTime(0.9 * k, now); og.gain.exponentialRampToValueAtTime(0.001, now + 1);
    o.connect(og).connect(this.master); o.start(now); o.stop(now + 1.05);
  }

  /** dry fire: the hammer falls on nothing */
  click() {
    if (!this.ctx || this.muted) return;
    this.gunChain(); const at = this.ctx.currentTime;
    this.layer(this.gunBus!, at, 'bandpass', 2800, 2, 0.35, 0.025); this.layer(this.gunBus!, at + 0.012, 'bandpass', 5200, 2, 0.15, 0.015);
  }
  /** Short filtered noise burst: tyre pop, magazine clack, grenade bounce. */
  private burst(secs: number, freq: number, gain: number, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, n = this.noise(secs, 3);
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = 1.2;
    const g = ctx.createGain(); g.gain.value = gain;
    n.connect(f).connect(g).connect(this.master); n.start();
  }
  pop() { this.burst(0.35, 600, 1.1, 'lowpass'); }
  magOut() { this.burst(0.08, 2600, 0.5); }
  magIn() { this.burst(0.06, 1800, 0.7); setTimeout(() => this.burst(0.05, 3200, 0.45), 90); }
  tink(k = 1) { this.burst(0.07, 3800, 0.35 * k); }
  /** gun out of the holster / off the sling: cloth rustle, then a metal clack (heavier for long guns) */
  equip(cat: string) {
    const big = cat !== 'pistol' && cat !== 'smg' && cat !== 'thrown';
    this.burst(0.14, big ? 800 : 1300, 0.22, 'lowpass');
    if (cat !== 'thrown') setTimeout(() => this.burst(0.045, big ? 2200 : 3000, big ? 0.42 : 0.3), big ? 170 : 120);
  }
  /** slide / charging handle / pump: back, then forward */
  rack() { this.burst(0.05, 1500, 0.6); setTimeout(() => this.burst(0.06, 2500, 0.55), 110); }
  /** a shotgun shell pushed into the tube */
  shell() { this.burst(0.04, 2100, 0.35); setTimeout(() => this.burst(0.03, 3400, 0.2), 40); }
}

/** Gun voices: crack [Hz, gain, s], muzzle blast body [lowpass Hz, gain, s], boom [Hz from, Hz to, gain, s],
 *  action click [delay s, Hz, gain] (slide / bolt cycling), echo amount. */
interface GunVoice { crack: [number, number, number]; body: [number, number, number]; boom: [number, number, number, number]; mech?: [number, number, number]; wet: number }
const GUN: Record<string, GunVoice> = {
  pistol: { crack: [3200, 0.55, 0.06], body: [950, 0.55, 0.17], boom: [150, 45, 0.6, 0.13], mech: [0.045, 2700, 0.2], wet: 0.4 },
  uzi: { crack: [3900, 0.42, 0.035], body: [1250, 0.4, 0.085], boom: [175, 60, 0.38, 0.07], mech: [0.022, 3100, 0.12], wet: 0.28 },
  ak: { crack: [2300, 0.62, 0.07], body: [700, 0.75, 0.22], boom: [112, 36, 0.8, 0.17], mech: [0.032, 1900, 0.16], wet: 0.55 },
  m416: { crack: [3000, 0.56, 0.055], body: [880, 0.6, 0.16], boom: [128, 42, 0.62, 0.13], mech: [0.03, 2600, 0.13], wet: 0.48 },
  shotgun: { crack: [1700, 0.66, 0.09], body: [520, 0.95, 0.36], boom: [78, 30, 1.0, 0.3], wet: 0.75 },
  sniper: { crack: [2800, 0.9, 0.08], body: [620, 0.95, 0.42], boom: [70, 24, 1.05, 0.46], mech: [0.25, 1700, 0.18], wet: 1.0 },
  minigun: { crack: [3500, 0.34, 0.026], body: [1050, 0.32, 0.05], boom: [165, 70, 0.3, 0.05], wet: 0.12 },
  rpg: { crack: [1200, 0.5, 0.1], body: [420, 0.85, 0.6], boom: [62, 28, 0.85, 0.42], wet: 0.85 },
};
