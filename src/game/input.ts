/** Keyboard + touch input, read once per frame. */
const CODES: Record<string, string> = {
  KeyW: 'w', KeyA: 'a', KeyS: 's', KeyD: 'd', KeyE: 'e', KeyF: 'f', KeyC: 'c', KeyM: 'm', KeyP: 'p', KeyH: 'h',
  ArrowUp: 'arrowup', ArrowDown: 'arrowdown', ArrowLeft: 'arrowleft', ArrowRight: 'arrowright',
  Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5', Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9',
  Numpad0: '0', Numpad1: '1', Numpad2: '2', Numpad3: '3', Numpad4: '4', Numpad5: '5', Numpad6: '6', Numpad7: '7', Numpad8: '8', Numpad9: '9',
  KeyQ: 'q', KeyR: 'r', KeyG: 'g', KeyT: 't', KeyY: 'y', KeyV: 'v', KeyK: 'k', F3: 'f3', Tab: 'tab',
  Minus: '-', NumpadSubtract: '-', Equal: '+', NumpadAdd: '+',
  AltLeft: 'alt', AltRight: 'alt', Space: ' ', ShiftLeft: 'shift', ShiftRight: 'shift', Enter: 'enter', NumpadEnter: 'enter', Escape: 'escape',
};
function keyName(e: KeyboardEvent): string | null {
  return CODES[e.code] ?? (e.key ? e.key.toLowerCase() : null);
}

export class Input {
  keys = new Set<string>();
  private pressed = new Set<string>();
  stick = { x: 0, y: 0, id: -1 as number, cx: 0, cy: 0 };
  btn = new Set<string>();
  touchMode = false;
  camYawDelta = 0;
  camPitchDelta = 0;
  private drag = { id: -1 as number, x: 0, y: 0 };
  private cleanup: (() => void)[] = [];
  fireHeld = false;
  aimHeld = false;
  /** mouse wheel this frame (notches: + = towards you / down) */
  wheel = 0;
  /** raw mouse movement this frame while the weapon wheel is open (it steers the wheel, not the camera) */
  wheelOpen = false; wheelX = 0; wheelY = 0;
  sens = 1;
  /** True once per press of any key name (e.g. '1', 'r', 'mouse0'). */
  tapped(k: string) { return this.pressed.has(k); }

  constructor(private canvas: HTMLCanvasElement) {
    const on = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void, target: Window | HTMLElement = window) => {
      target.addEventListener(t, f as EventListener, { passive: false });
      this.cleanup.push(() => target.removeEventListener(t, f as EventListener));
    };
    // Physical keys (e.code), so WASD works on any keyboard layout (e.g. Hindi) and with Shift held.
    // A press counts ONCE, on key-down only; held-key auto-repeat is ignored for one-shot actions.
    on('keydown', (e) => {
      const k = keyName(e);
      if (!k) return;
      if (!e.repeat && !this.keys.has(k)) this.pressed.add(k);
      this.keys.add(k);
      if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'alt', 'f3', 'tab'].includes(k)) e.preventDefault();   // Tab = weapon wheel, not focus
    });
    on('keyup', (e) => {
      if (e.code === 'AltLeft' || e.code === 'AltRight') e.preventDefault();   // no browser menu bar
      const k = keyName(e);
      if (k) this.keys.delete(k);
    });
    on('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.keys.clear(); });

    // mouse drag to orbit the camera
    let mouseDown = false, lx = 0, ly = 0;
    on('mousedown', (e) => {
      if (e.target !== canvas && document.pointerLockElement !== canvas) return;
      if (e.button === 0) { mouseDown = true; lx = e.clientX; ly = e.clientY; this.fireHeld = true; this.pressed.add('mouse0'); }
      if (e.button === 2) { this.aimHeld = true; mouseDown = true; lx = e.clientX; ly = e.clientY; }   // right-drag also turns the camera
    });
    on('mouseup', (e) => {
      if (e.button === 0) { this.fireHeld = false; }
      if (e.button === 2) this.aimHeld = false;
      if (!this.fireHeld && !this.aimHeld) mouseDown = false;
    });
    on('contextmenu', (e) => { if (e.target === canvas) e.preventDefault(); });
    on('wheel', (e) => {
      if (e.target !== canvas && document.pointerLockElement !== canvas && !this.wheelOpen) return;
      e.preventDefault();
      this.wheel += Math.sign(e.deltaY);
    });
    on('mousemove', (e) => {
      if (document.pointerLockElement === canvas) {   // mouse-look while a weapon is out
        // Chrome sometimes reports one huge jump right after locking: ignore it
        if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
        if (this.wheelOpen) { this.wheelX += e.movementX; this.wheelY += e.movementY; return; }
        const k = this.aimHeld ? 0.65 : 1;   // finer control while aiming down the sights
        this.camYawDelta += e.movementX * 0.0024 * this.sens * k;
        this.camPitchDelta += e.movementY * 0.002 * this.sens * k;
        return;
      }
      if (!mouseDown) return;
      this.camYawDelta += (e.clientX - lx) * 0.006;
      this.camPitchDelta += (e.clientY - ly) * 0.004;
      lx = e.clientX; ly = e.clientY;
    });

    // touch: left stick, right-side drag = camera, buttons
    const stickEl = document.getElementById('stick');
    const knob = document.getElementById('knob');
    on('touchstart', (e) => {
      if (!this.touchMode) this.setTouchMode(true);
      for (const t of Array.from(e.changedTouches)) {
        const el = t.target as HTMLElement;
        if (stickEl && (el === stickEl || el === knob)) {
          const r = stickEl.getBoundingClientRect();
          this.stick.id = t.identifier; this.stick.cx = r.left + r.width / 2; this.stick.cy = r.top + r.height / 2;
          this.moveStick(t.clientX, t.clientY);
          e.preventDefault();
        } else if (el.dataset && el.dataset.k) {
          const k = el.dataset.k;
          this.btn.add(k); this.pressed.add('btn:' + k);
          // phone weapons go through the same paths as the mouse / keys: FIRE = left button, AIM = right button
          // (a toggle: tap to raise the gun, tap again to lower it), WPN opens the weapon wheel (btn:wpn)
          if (k === 'fire') { this.fireHeld = true; this.pressed.add('mouse0'); }
          else if (k === 'aim') this.aimHeld = !this.aimHeld;
          if (k !== 'aim') el.classList.add('on');
          e.preventDefault();
        } else if (el === canvas && this.drag.id < 0) {
          this.drag = { id: t.identifier, x: t.clientX, y: t.clientY };
        }
      }
    });
    on('touchmove', (e) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.stick.id) this.moveStick(t.clientX, t.clientY);
        if (t.identifier === this.drag.id) {
          this.camYawDelta += (t.clientX - this.drag.x) * 0.008;
          this.camPitchDelta += (t.clientY - this.drag.y) * 0.005;
          this.drag.x = t.clientX; this.drag.y = t.clientY;
        }
      }
      e.preventDefault();
    });
    const end = (e: TouchEvent) => {
      for (const t of Array.from(e.changedTouches)) {
        if (t.identifier === this.stick.id) { this.stick.id = -1; this.stick.x = this.stick.y = 0; if (knob) knob.style.transform = ''; }
        if (t.identifier === this.drag.id) this.drag.id = -1;
        const el = t.target as HTMLElement;
        if (el.dataset && el.dataset.k) {
          this.btn.delete(el.dataset.k);
          if (el.dataset.k === 'fire') this.fireHeld = false;
          if (el.dataset.k !== 'aim') el.classList.remove('on');
        }
      }
    };
    on('touchend', end);
    on('touchcancel', end);
    if (matchMedia('(pointer: coarse)').matches) this.setTouchMode(true);
  }

  setTouchMode(on: boolean) {
    this.touchMode = on;
    document.body.classList.toggle('touchmode', on);
    document.getElementById('touch')?.classList.toggle('hidden', !on);
  }

  private moveStick(x: number, y: number) {
    let dx = x - this.stick.cx, dy = y - this.stick.cy;
    const max = 55, l = Math.hypot(dx, dy);
    if (l > max) { dx = (dx / l) * max; dy = (dy / l) * max; }
    this.stick.x = dx / max; this.stick.y = dy / max;
    const knob = document.getElementById('knob');
    if (knob) knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  /** forward/back (-1..1, + = forward) and right/left (-1..1, + = right). */
  axes() {
    const k = this.keys;
    let f = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0);
    let r = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
    if (this.stick.id >= 0) { f = -this.stick.y; r = this.stick.x; }
    return { f, r };
  }
  /** hold Alt: walk */
  get walk() { return this.keys.has('alt'); }
  get run() { return this.keys.has('shift') || this.btn.has('run'); }
  get brake() { return this.keys.has(' ') || this.btn.has('brake'); }
  get horn() { return this.keys.has('h') || this.btn.has('horn'); }
  /** True once per key press. */
  hit(name: 'enter' | 'cam' | 'mute' | 'pause') {
    const map = { enter: ['e', 'f', 'enter', 'btn:enter'], cam: ['c', 'btn:cam'], mute: ['m'], pause: ['escape', 'p'] }[name];
    return map.some((k) => this.pressed.has(k));
  }
  endFrame() { this.pressed.clear(); this.camYawDelta = 0; this.camPitchDelta = 0; this.wheel = 0; }
  dispose() { this.cleanup.forEach((f) => f()); }
}
