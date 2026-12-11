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

  /** Gunshot: sharp crack + low thump, per weapon. */
  /** A gunshot. pan -1 left .. 1 right, dist in metres, behind = from behind the camera (duller, so you can tell). */
  shot(kind: string, pan = 0, dist = 0, behind = false) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx, now = ctx.currentTime;
    // [noise length s, crack filter Hz, crack gain, thump Hz]
    const T: Record<string, number[]> = { pistol: [0.18, 2600, 0.45, 150], ak: [0.16, 2000, 0.5, 120], sniper: [0.6, 1400, 0.85, 70], rpg: [0.7, 700, 0.6, 60],
      uzi: [0.09, 3000, 0.36, 180], m416: [0.13, 2300, 0.46, 135], shotgun: [0.5, 1100, 0.85, 62], minigun: [0.06, 2600, 0.3, 150] };
    const P = T[kind] ?? T.pistol;
    const fall = Math.max(0.16, 1 - dist / 110), dull = (1 - Math.min(0.65, dist / 160)) * (behind ? 0.55 : 1);
    const out = ctx.createStereoPanner(); out.pan.value = Math.max(-1, Math.min(1, pan)); out.connect(this.master);
    const n = this.noise(P[0] + Math.min(0.25, dist / 400), 4);   // far shots ring out a little longer (echo off buildings)
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = P[1] * dull;
    const g = ctx.createGain(); g.gain.value = P[2] * fall;
    n.connect(f).connect(g).connect(out); n.start();
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.frequency.setValueAtTime(P[3], now); o.frequency.exponentialRampToValueAtTime(30, now + 0.15);
    og.gain.setValueAtTime(0.5 * fall, now); og.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    o.connect(og).connect(out); o.start(now); o.stop(now + 0.2);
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

  click() { this.beep(2400, 0.03); }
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
