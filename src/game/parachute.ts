import * as THREE from 'three';

/**
 * Ram-air parachute for jumping out of the helicopter: an arched canopy (saffron / white / green cells, so it reads
 * from far away against the sky), suspension lines down to the shoulders and two brake toggles. Opens with a short
 * inflate (span and depth grow from a bundle), tilts into turns. Built from plain geometry, no downloads.
 */
export class Parachute {
  readonly group = new THREE.Group();
  private canopy = new THREE.Group();
  private lines: THREE.LineSegments;
  private open = 0;

  constructor() {
    // the canopy: a slice of a cylinder whose axis runs front-to-back (chord), arched across the span
    const R = 3.6, chord = 2.5, arc = (100 * Math.PI) / 180;
    const geo = new THREE.CylinderGeometry(R, R, chord, 28, 1, true, Math.PI / 2 - arc / 2, arc);
    geo.rotateZ(Math.PI / 2);                 // axis along x (the player's forward)
    geo.translate(0, 6.15 - R, 0);            // top of the arch about 6 m above the feet
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 8;
    const g = cv.getContext('2d')!;
    const cols = ['#ff8a1c', '#ffffff', '#1f9a45', '#ffffff', '#ff8a1c', '#ffffff', '#1f9a45', '#ffffff', '#ff8a1c'];
    cols.forEach((c, i) => { g.fillStyle = c; g.fillRect((i * 256) / cols.length, 0, 256 / cols.length + 1, 8); });
    g.fillStyle = 'rgba(0,0,0,.25)'; for (let i = 1; i < cols.length; i++) g.fillRect((i * 256) / cols.length - 1, 0, 2, 8);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.75 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;   // the canvas runs round the arch (u), so each colour is one cell from front to back
    this.canopy.add(mesh);
    // suspension lines: from 7 points along each edge of the arch (front and back) to the two shoulders
    const pts: number[] = [];
    for (const xe of [chord / 2 - 0.15, -chord / 2 + 0.15]) {
      for (let i = 0; i <= 6; i++) {
        const th = Math.PI / 2 - arc / 2 + (arc * i) / 6;
        const y = 6.15 - R + R * Math.sin(th), z = R * Math.cos(th);
        const sz = z > 0 ? 0.22 : -0.22;
        pts.push(xe, y, z, 0.05, 1.5, sz);
      }
    }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.lines = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x2a2a2a, transparent: true, opacity: 0.75 }));
    this.group.add(this.canopy, this.lines);
    this.group.visible = false;
  }

  /** Show it bundled (k = 0) through fully open (k = 1). */
  setOpen(k: number) {
    this.open = Math.max(0, Math.min(1, k));
    const e = 1 - Math.pow(1 - this.open, 3);
    this.canopy.scale.set(0.35 + 0.65 * e, 0.4 + 0.6 * e, 0.12 + 0.88 * e);
    this.canopy.position.y = (1 - e) * 2.2;
    this.lines.scale.set(1, 0.4 + 0.6 * e, 0.12 + 0.88 * e);
    this.group.visible = this.open > 0;
  }

  /** Put it over the player: position, heading (+x forward), bank angle in a turn. */
  place(x: number, y: number, z: number, h: number, bank: number) {
    this.group.position.set(x, y, z);
    this.group.rotation.set(bank, -h, 0, 'YXZ');
  }

  hide() { this.group.visible = false; this.open = 0; }
}
