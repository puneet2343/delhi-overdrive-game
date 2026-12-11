/* The frame pacer that keeps the frame time steady (dynamic resolution). The graphics settings themselves (profiles,
   every option) live in gfx.ts; the pacer only moves the render resolution between the limits they give it, and
   eases far detail one step when the resolution is already at its lowest. It never changes anything near the
   player, the number of people and cars, physics, collisions or input. */

/** the limits the pacer works within: render resolution (x the screen's own pixel ratio), most and least */
export interface Profile { maxPR: number; minPR: number }

/** What the pacer wants changed after a window of frames. */
export type PaceStep = { pr: number; distant: number } | null;

/**
 * Frame pacer. Looks at the frame times of each ~2 s window (the average and the slowest tenth, so a steady 45 is
 * preferred to a jumpy 60) and, within the profile's limits:
 *  - when frames are slow: lowers the resolution in one jump to what should hold; at the lowest resolution, draws
 *    far-away things a little less far (one step);
 *  - when frames have been quick for ~10 s: gives back the far detail first, then resolution, a little at a time.
 * Each resolution change costs a frame, so it changes rarely and never flip-flops.
 */
export class FramePacer {
  private dts: number[] = [];
  private t = 0;
  private good = 0;
  /** seconds still to skip: the first moments after starting or switching are not typical (shaders, uploads) */
  private settle = 5;
  /** far-detail step: 0 = the profile's own distances, 1 = a little shorter */
  distant = 0;
  reset() { this.dts.length = 0; this.t = 0; this.good = -3; this.distant = 0; this.settle = 4; }
  sample(dt: number, pr: number, p: Profile): PaceStep {
    if (dt <= 0 || dt > 0.25) return null;            // paused, tab in the background, a load hitch
    if (this.settle > 0) { this.settle -= dt; return null; }
    this.dts.push(dt * 1000); this.t += dt;
    if (this.t < 2) return null;
    const d = this.dts.sort((a, b) => a - b), n = d.length;
    const avg = d.reduce((a, b) => a + b, 0) / n, p90 = d[Math.floor(n * 0.9)];
    this.dts.length = 0; this.t = 0;
    const slow = p90 > 30 || avg > 22.2;               // below ~45 fps on average, or the slow tenth under ~33
    const quick = avg < 17.6 && p90 < 20;              // a steady ~57+ fps
    if (slow) {
      this.good = -6;                                  // ~12 s before anything climbs back
      if (pr > p.minPR + 0.001) {
        const ratio = avg > 22.2 ? Math.sqrt(Math.min(1, 18 / avg)) : 0.92;
        const next = Math.max(p.minPR, Math.min(pr - 0.05, Math.round(pr * ratio * 20) / 20));
        return { pr: next, distant: this.distant };
      }
      if (this.distant === 0) { this.distant = 1; return { pr, distant: 1 }; }
      return null;
    }
    if (quick) {
      if (++this.good < 5) return null;
      this.good = 0;
      if (this.distant > 0) { this.distant = 0; return { pr, distant: 0 }; }
      if (pr < p.maxPR - 0.001) return { pr: Math.min(p.maxPR, Math.round((pr + 0.1) * 20) / 20), distant: 0 };
      return null;
    }
    this.good = Math.min(this.good, 0);
    return null;
  }
}
