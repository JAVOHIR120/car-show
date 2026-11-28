// The satnav's route in the street, as Forza Horizon draws it: a band of glowing chevrons along
// the road ahead of the car (the next 160 m), drifting forward, and a pillar of light over the
// destination that shows from far off.
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three';

const AHEAD = 160; // m of route drawn ahead of the car
const STEP = 1.5; // m between the strip's cross sections
const WIDTH = 1.7; // m
const MAX = Math.ceil(AHEAD / STEP) + 4;
const CHEVRON = 2.6; // m of road per chevron

/** Chevrons pointing up the texture (+v), white on transparent, soft edges. */
function chevronTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const draw = (width, alpha) => {
    g.strokeStyle = `rgba(255,255,255,${alpha})`;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(22, 92);
    g.lineTo(64, 44);
    g.lineTo(106, 92);
    g.stroke();
  };
  draw(30, 0.18);
  draw(20, 0.45);
  draw(12, 1);
  const tex = new CanvasTexture(c);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = 8;
  return tex;
}

export class RouteLine {
  constructor(parent) {
    const geo = new BufferGeometry();
    this._pos = new Float32Array(MAX * 2 * 3);
    this._uv = new Float32Array(MAX * 2 * 2);
    this._alpha = new Float32Array(MAX * 2 * 4);
    const index = new Uint16Array((MAX - 1) * 6);
    for (let i = 0; i < MAX - 1; i++) {
      const v = i * 2;
      index.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], i * 6);
    }
    geo.setAttribute('position', new BufferAttribute(this._pos, 3));
    geo.setAttribute('uv', new BufferAttribute(this._uv, 2));
    geo.setAttribute('color', new BufferAttribute(this._alpha, 4));
    geo.setIndex(new BufferAttribute(index, 1));
    geo.setDrawRange(0, 0);
    this.tex = chevronTexture();
    // a light of its own (unlit, above white), so it glows on the asphalt in sun and shade alike
    const colour = new Color('#2f7bff').multiplyScalar(2.2);
    this.strip = new Mesh(
      geo,
      new MeshBasicMaterial({
        map: this.tex,
        color: colour,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -12,
        polygonOffsetUnits: -24,
        side: DoubleSide,
        fog: true,
      }),
    );
    this.strip.name = 'route-line';
    this.strip.renderOrder = 12;
    this.strip.frustumCulled = false;
    this.strip.visible = false;
    // the destination: a column of light
    const beam = new CylinderGeometry(1.4, 1.4, 90, 24, 1, true);
    beam.translate(0, 45, 0);
    const shade = new Float32Array(beam.attributes.position.count * 4);
    for (let i = 0; i < beam.attributes.position.count; i++) {
      const y = beam.attributes.position.getY(i) / 90;
      shade.set([1, 1, 1, (1 - y) ** 1.6 * 0.55], i * 4);
    }
    beam.setAttribute('color', new BufferAttribute(shade, 4));
    this.beam = new Mesh(
      beam,
      new MeshBasicMaterial({
        color: new Color('#5a9bff').multiplyScalar(1.6),
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        side: DoubleSide,
        fog: false,
      }),
    );
    this.beam.name = 'route-goal';
    this.beam.renderOrder = 21;
    this.beam.visible = false;
    parent.add(this.strip, this.beam);
    this._built = -1;
    this._route = null;
  }

  /** A new route (or none). */
  set(route) {
    this._route = route;
    this._built = -1;
    this.strip.visible = !!route;
    this.beam.visible = !!route;
    if (route) this.beam.position.set(route.to.x, 0, route.to.z);
  }

  /**
   * Every frame: the band from where the car is along the route, rebuilt every few metres; the
   * chevrons drift forward.
   * @param {number} along the car's distance along the route (m)
   * @param {number} dt
   * @param {(roadIndex: number) => {width:number, oneway:boolean}} roadOf
   */
  update(along, dt, roadOf) {
    const route = this._route;
    if (!route) return;
    this.tex.offset.y -= dt * 0.55;
    if (Math.abs(along - this._built) < 2) return;
    this._built = along;
    const { pts, cum, roads } = route;
    const n = pts.length / 2;
    let i = 0;
    while (i < n - 2 && cum[i + 1] < along) i++;
    const P = this._pos;
    const UV = this._uv;
    const A = this._alpha;
    let k = 0;
    const end = Math.min(route.length, along + AHEAD);
    for (let s = Math.max(0, along - 3); s <= end && k < MAX; s += STEP) {
      while (i < n - 2 && cum[i + 1] < s) i++;
      const segLen = cum[i + 1] - cum[i] || 1;
      const t = Math.min(1, Math.max(0, (s - cum[i]) / segLen));
      const ax = pts[2 * i];
      const az = pts[2 * i + 1];
      const bx = pts[2 * i + 2];
      const bz = pts[2 * i + 3];
      let dx = bx - ax;
      let dz = bz - az;
      const L = Math.hypot(dx, dz) || 1;
      dx /= L;
      dz /= L;
      // on the right-hand lane of a two-way street (traffic keeps right in Uzbekistan)
      const road = roadOf(roads[i + 1]);
      const lane = road.oneway ? 0 : Math.min(3.2, road.width * 0.22);
      // the right, facing along (dx, dz): heading 0 looks along +Z with +X on the left
      const rx = -dz;
      const rz = dx;
      const cx = ax + dx * L * t + rx * lane;
      const cz = az + dz * L * t + rz * lane;
      const o = k * 6;
      P[o] = cx - rx * WIDTH * 0.5;
      P[o + 1] = 0;
      P[o + 2] = cz - rz * WIDTH * 0.5;
      P[o + 3] = cx + rx * WIDTH * 0.5;
      P[o + 4] = 0;
      P[o + 5] = cz + rz * WIDTH * 0.5;
      const v = s / CHEVRON;
      UV.set([0, v, 1, v], k * 4);
      // faded in just ahead of the car and out at the far end
      const near = Math.min(1, Math.max(0, (s - along - 2) / 8));
      const far = Math.min(1, Math.max(0, (end - s) / 30));
      const a = 0.85 * near * far;
      A.set([1, 1, 1, a, 1, 1, 1, a], k * 8);
      k++;
    }
    const geo = this.strip.geometry;
    geo.setDrawRange(0, Math.max(0, k - 1) * 6);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.uv.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
  }

  dispose() {
    this.strip.removeFromParent();
    this.beam.removeFromParent();
    this.strip.geometry.dispose();
    this.strip.material.dispose();
    this.beam.geometry.dispose();
    this.beam.material.dispose();
    this.tex.dispose();
  }
}
