'use client';
/* Menu navigation with keyboard and controller (mouse and touch work through the buttons themselves).
   Up / down (arrows, W / S, d-pad, left stick) move the focus between the items marked data-nav inside the active
   menu root; left / right change a value (data-nav-left / data-nav-right handlers); Enter / Space / A press it;
   Esc / Backspace / B go back. Only one root listens at a time: the newest mounted one. */

import { useEffect, useRef } from 'react';

type Back = (() => void) | null;
const stack: { root: () => HTMLElement | null; back: () => Back }[] = [];

export function useMenuNav(rootRef: React.RefObject<HTMLElement | null>, back: Back, active = true) {
  const backRef = useRef(back);
  backRef.current = back;
  useEffect(() => {
    if (!active) return;
    const entry = { root: () => rootRef.current, back: () => backRef.current };
    stack.push(entry);
    // focus the first item when the menu opens (keyboard and controller users start somewhere sensible)
    const t = setTimeout(() => {
      const r = rootRef.current;
      if (r && !r.contains(document.activeElement)) items(r)[0]?.focus({ preventScroll: true });
    }, 30);
    return () => { clearTimeout(t); const i = stack.indexOf(entry); if (i >= 0) stack.splice(i, 1); };
  }, [active, rootRef]);
}

function items(root: HTMLElement) {
  return [...root.querySelectorAll<HTMLElement>('[data-nav]')].filter((e) => !e.hasAttribute('disabled') && e.offsetParent !== null);
}
function move(d: number) {
  const top = stack[stack.length - 1]; const r = top?.root(); if (!r) return;
  const list = items(r); if (!list.length) return;
  const i = list.indexOf(document.activeElement as HTMLElement);
  const n = i < 0 ? 0 : (i + d + list.length) % list.length;
  list[n].focus({ preventScroll: false });
  list[n].scrollIntoView({ block: 'nearest' });
}
function side(d: number) {
  const el = document.activeElement as HTMLElement | null;
  el?.dispatchEvent(new CustomEvent(d < 0 ? 'nav-left' : 'nav-right', { bubbles: true }));
}
function press() { (document.activeElement as HTMLElement | null)?.click(); }
function goBack() { const top = stack[stack.length - 1]; top?.back()?.(); }

if (typeof window !== 'undefined' && !(window as unknown as { __navOn?: boolean }).__navOn) {
  (window as unknown as { __navOn?: boolean }).__navOn = true;
  window.addEventListener('keydown', (e) => {
    if (!stack.length || document.body.classList.contains('playing')) return;
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 's' || k === 'S') { move(1); e.preventDefault(); }
    else if (k === 'ArrowUp' || k === 'w' || k === 'W') { move(-1); e.preventDefault(); }
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') { side(-1); e.preventDefault(); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { side(1); e.preventDefault(); }
    else if (k === 'Escape' || k === 'Backspace') {
      // in the pause menu itself the game handles Esc (it resumes); deeper panels go back one level
      if (document.body.classList.contains('ingame') && stack.length === 1) return;
      goBack(); e.preventDefault();
    }
  });
  // controller: polled while a menu is open (edge-triggered, with key repeat on held directions)
  const prev: Record<string, number> = {};
  const poll = () => {
    requestAnimationFrame(poll);
    if (!stack.length || document.body.classList.contains('playing')) return;
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const g = [...pads].find((p) => p && p.connected);
    if (!g) return;
    document.body.classList.add('pad');
    const now = performance.now();
    const ax = g.axes[0] ?? 0, ay = g.axes[1] ?? 0;
    const state: Record<string, boolean> = {
      up: !!g.buttons[12]?.pressed || ay < -0.6, down: !!g.buttons[13]?.pressed || ay > 0.6,
      left: !!g.buttons[14]?.pressed || ax < -0.6, right: !!g.buttons[15]?.pressed || ax > 0.6,
      a: !!g.buttons[0]?.pressed, b: !!g.buttons[1]?.pressed,
    };
    for (const k in state) {
      if (!state[k]) { prev[k] = 0; continue; }
      const first = !prev[k], rep = prev[k] && now - prev[k] > 380 && (k === 'up' || k === 'down' || k === 'left' || k === 'right');
      if (!first && !rep) continue;
      prev[k] = first ? now : now - 260;   // held: repeat every ~120 ms after the first 380 ms
      if (k === 'up') move(-1); else if (k === 'down') move(1); else if (k === 'left') side(-1); else if (k === 'right') side(1);
      else if (k === 'a') press(); else if (k === 'b') goBack();
    }
  };
  requestAnimationFrame(poll);
  window.addEventListener('mousemove', () => document.body.classList.remove('pad'), { passive: true });
}
