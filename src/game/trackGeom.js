// The geometry of a race track: a closed centre line through control points (a centripetal
// Catmull-Rom spline, so it never loops or overshoots between close points), sampled every metre
// with its direction, its left normal, its curvature and its width; and strips laid along it
// (road, lines, kerbs, shoulders), each a ribbon between two offsets from the centre line.
//
// Axes as everywhere in this project: +X east, +Z south, y up; heading 0 looks along +Z and a
// positive angle turns to the left. The left of a direction (dx, dz) is (dz, -dx).
import { BufferAttribute, BufferGeometry } from 'three';

/**
 * Sample a closed centripetal Catmull-Rom spline.
 * @param {{x:number, z:number, w:number}[]} pts control points with the road width there
 * @param {number} step metres between samples
 */
export function sampleLoop(pts, step = 1) {
  const n = pts.length;
  // dense polyline first (fixed steps per span), then resampled to equal arc length
  const dense = [];
  const dw = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const k = (a, b) => Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z)));
    const t0 = 0;
    const t1 = t0 + k(p0, p1);
    const t2 = t1 + k(p1, p2);
    const t3 = t2 + k(p2, p3);
    const segs = 64;
    for (let j = 0; j < segs; j++) {
      const t = t1 + ((t2 - t1) * j) / segs;
      const lerp = (a, b, ta, tb) => ({ x: ((tb - t) * a.x + (t - ta) * b.x) / (tb - ta), z: ((tb - t) * a.z + (t - ta) * b.z) / (tb - ta) });
      const a1 = lerp(p0, p1, t0, t1);
      const a2 = lerp(p1, p2, t1, t2);
      const a3 = lerp(p2, p3, t2, t3);
      const b1 = lerp(a1, a2, t0, t2);
      const b2 = lerp(a2, a3, t1, t3);
      const c = lerp(b1, b2, t1, t2);
      dense.push(c.x, c.z);
      // width eased between the two control points
      const f = j / segs;
      const e = f * f * (3 - 2 * f);
      dw.push(p1.w + (p2.w - p1.w) * e);
    }
  }
  const m = dense.length / 2;
  const cum = new Float64Array(m + 1);
  for (let i = 1; i <= m; i++) {
    const a = (i - 1) % m;
    const b = i % m;
    cum[i] = cum[i - 1] + Math.hypot(dense[2 * b] - dense[2 * a], dense[2 * b + 1] - dense[2 * a + 1]);
  }
  const length = cum[m];
  const count = Math.round(length / step);
  const ds = length / count;
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  const w = new Float64Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const s = i * ds;
    while (cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    const a = j % m;
    const b = (j + 1) % m;
    x[i] = dense[2 * a] + (dense[2 * b] - dense[2 * a]) * t;
    z[i] = dense[2 * a + 1] + (dense[2 * b + 1] - dense[2 * a + 1]) * t;
    w[i] = dw[a] + (dw[b] - dw[a]) * t;
  }
  // directions, left normals, signed curvature (+ bending left)
  const tx = new Float64Array(count);
  const tz = new Float64Array(count);
  const curv = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const p = (i - 1 + count) % count;
    const q = (i + 1) % count;
    const dx = x[q] - x[p];
    const dz = z[q] - z[p];
    const L = Math.hypot(dx, dz) || 1;
    tx[i] = dx / L;
    tz[i] = dz / L;
  }
  for (let i = 0; i < count; i++) {
    const p = (i - 2 + count) % count;
    const q = (i + 2) % count;
    const ha = Math.atan2(tx[p], tz[p]);
    const hb = Math.atan2(tx[q], tz[q]);
    curv[i] = Math.atan2(Math.sin(hb - ha), Math.cos(hb - ha)) / (4 * ds);
  }
  // smooth the curvature a little (it drives kerbs and the racing line)
  const sm = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    let a = 0;
    for (let k = -4; k <= 4; k++) a += curv[(i + k + count) % count];
    sm[i] = a / 9;
  }
  return { count, step: ds, length, x, z, w, tx, tz, nx: tz, nz: tx.map((v) => -v), curv: sm };
}

/**
 * A strip along the track between two signed offsets from the centre line (+ to the left),
 * from sample i0 to i1 (wrapping; i1 may be beyond count). UV: u across in metres / uScale,
 * v along in metres / vScale.
 * @param {ReturnType<typeof sampleLoop>} c
 * @param {(i:number)=>number} offA
 * @param {(i:number)=>number} offB
 * @param {{y?:number|((i:number,side:0|1)=>number), i0?:number, i1?:number, uScale?:number, vScale?:number, colour?:(i:number)=>number[]}} [o]
 */
export function strip(c, offA, offB, o = {}) {
  const i0 = o.i0 ?? 0;
  const i1 = o.i1 ?? c.count; // inclusive end: a closed loop repeats its first sample
  const rows = i1 - i0 + 1;
  const pos = new Float32Array(rows * 2 * 3);
  const uv = new Float32Array(rows * 2 * 2);
  const nrm = new Float32Array(rows * 2 * 3);
  const col = o.colour ? new Float32Array(rows * 2 * 3) : null;
  const uS = o.uScale ?? 1;
  const vS = o.vScale ?? 1;
  const yOf = typeof o.y === 'function' ? o.y : () => o.y ?? 0;
  for (let r = 0; r < rows; r++) {
    const i = (i0 + r) % c.count;
    const a = offA(i);
    const b = offB(i);
    const v = ((i0 + r) * c.step) / vS;
    const ax = c.x[i] + c.nx[i] * a;
    const az = c.z[i] + c.nz[i] * a;
    const bx = c.x[i] + c.nx[i] * b;
    const bz = c.z[i] + c.nz[i] * b;
    pos.set([ax, yOf(i, 0), az, bx, yOf(i, 1), bz], r * 6);
    uv.set([a / uS, v, b / uS, v], r * 4);
    nrm.set([0, 1, 0, 0, 1, 0], r * 6);
    if (col) {
      const k = o.colour(i);
      col.set([...k, ...k], r * 6);
    }
  }
  const index = new Uint32Array((rows - 1) * 6);
  for (let r = 0; r < rows - 1; r++) {
    const v = r * 2;
    // counter-clockwise seen from above whichever side A is on
    index.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], r * 6);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nrm, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new BufferAttribute(col, 3));
  g.setIndex(new BufferAttribute(index, 1));
  // the winding above faces down when A is left of B; flip so the strip faces up
  if (offA(i0) > offB(i0)) flipIndex(g);
  g.computeBoundingSphere();
  return g;
}

function flipIndex(g) {
  const ix = g.index.array;
  for (let i = 0; i < ix.length; i += 3) {
    const t = ix[i + 1];
    ix[i + 1] = ix[i + 2];
    ix[i + 2] = t;
  }
}

/**
 * A wall along an offset: a vertical band from y0 to y1, facing the track (for the outer face of
 * a barrier line or the quay wall). Returns the geometry; u along in metres / uScale, v up.
 */
export function wall(c, off, y0, y1, o = {}) {
  const i0 = o.i0 ?? 0;
  const i1 = o.i1 ?? c.count;
  const rows = i1 - i0 + 1;
  const pos = new Float32Array(rows * 2 * 3);
  const uv = new Float32Array(rows * 2 * 2);
  const nrm = new Float32Array(rows * 2 * 3);
  const uS = o.uScale ?? 1;
  for (let r = 0; r < rows; r++) {
    const i = (i0 + r) % c.count;
    const d = off(i);
    const x = c.x[i] + c.nx[i] * d;
    const z = c.z[i] + c.nz[i] * d;
    // facing the centre line
    const s = d > 0 ? -1 : 1;
    pos.set([x, y0, z, x, y1, z], r * 6);
    uv.set([((i0 + r) * c.step) / uS, 0, ((i0 + r) * c.step) / uS, (y1 - y0) / uS], r * 4);
    nrm.set([c.nx[i] * s, 0, c.nz[i] * s, c.nx[i] * s, 0, c.nz[i] * s], r * 6);
  }
  const index = new Uint32Array((rows - 1) * 6);
  for (let r = 0; r < rows - 1; r++) {
    const v = r * 2;
    index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], r * 6);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nrm, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(new BufferAttribute(index, 1));
  if (off(i0) < 0) flipIndex(g);
  g.computeBoundingSphere();
  return g;
}

/** The polyline of an offset line, closed (for collision and the map). */
export function offsetLine(c, off, i0 = 0, i1 = c.count) {
  const out = [];
  for (let k = i0; k <= i1; k++) {
    const i = k % c.count;
    const d = off(i);
    out.push(c.x[i] + c.nx[i] * d, c.z[i] + c.nz[i] * d);
  }
  return out;
}

/** The nearest centre-line sample to a point, searched near a hint (or everywhere). */
export function nearestSample(c, x, z, hint = -1, window = 60) {
  let best = -1;
  let bd = Infinity;
  const scan = (i) => {
    const d = (c.x[i] - x) ** 2 + (c.z[i] - z) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  };
  if (hint < 0) for (let i = 0; i < c.count; i++) scan(i);
  else for (let k = -window; k <= window; k++) scan((hint + k + c.count) % c.count);
  return { i: best, d: Math.sqrt(bd) };
}
