// Geometry kit of the city: a growing triangle batch and the shapes laid into it (flat polygons,
// road ribbons, discs, walls). Everything is in metres, +Y up, the ground at y = 0.
import { BufferGeometry, Float32BufferAttribute, Mesh, ShapeUtils, Vector2 } from 'three';

export class Batch {
  constructor(colors = false) {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.c = colors ? [] : null;
    this.i = [];
  }

  get vertexCount() {
    return this.p.length / 3;
  }

  /** @returns {number} index of the new vertex */
  v(x, y, z, nx, ny, nz, u, v, col) {
    this.p.push(x, y, z);
    this.n.push(nx, ny, nz);
    this.uv.push(u, v);
    if (this.c) this.c.push(col.r, col.g, col.b);
    return this.p.length / 3 - 1;
  }

  tri(a, b, c) {
    this.i.push(a, b, c);
  }

  quad(a, b, c, d) {
    this.i.push(a, b, c, a, c, d);
  }

  /** A triangle that must face up, whatever order its corners came in. */
  triUp(a, b, c) {
    const p = this.p;
    const ax = p[a * 3];
    const az = p[a * 3 + 2];
    const up = (p[b * 3 + 2] - az) * (p[c * 3] - ax) - (p[b * 3] - ax) * (p[c * 3 + 2] - az);
    if (up >= 0) this.i.push(a, b, c);
    else this.i.push(a, c, b);
  }

  geometry() {
    if (!this.i.length) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    if (this.c) g.setAttribute('color', new Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }

  mesh(material, { cast = false, receive = true, order = 0, name = '' } = {}) {
    const g = this.geometry();
    if (!g) return null;
    const m = new Mesh(g, material);
    m.castShadow = cast;
    m.receiveShadow = receive;
    m.renderOrder = order;
    m.name = name;
    m.matrixAutoUpdate = false;
    return m;
  }

  get triangles() {
    return this.i.length / 3;
  }
}

/** Signed area of a flat x,z ring (positive = counter-clockwise in x,z as maths axes). */
export function ringArea(r) {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
  return a / 2;
}

export function ringCentre(r) {
  let x = 0;
  let z = 0;
  const n = r.length / 2;
  for (let i = 0; i < n; i++) {
    x += r[i * 2];
    z += r[i * 2 + 1];
  }
  return [x / n, z / n];
}

const toV2 = (r) => {
  const out = [];
  for (let i = 0; i < r.length; i += 2) out.push(new Vector2(r[i], r[i + 1]));
  return out;
};

/** Flat polygon (with holes) facing up at height y; uv = world x,z over `tile` metres. */
export function polygon(batch, outer, holes, y, tile, col) {
  const faces = ShapeUtils.triangulateShape(toV2(outer), holes.map(toV2));
  const all = [outer, ...holes];
  const base = batch.vertexCount;
  for (const r of all) for (let i = 0; i < r.length; i += 2) batch.v(r[i], y, r[i + 1], 0, 1, 0, r[i] / tile, r[i + 1] / tile, col);
  for (const f of faces) batch.triUp(base + f[0], base + f[1], base + f[2]);
}

/** Per-vertex side offsets of a polyline (mitred joints, the mitre capped). */
export function offsets(pts) {
  const n = pts.length / 2;
  const out = new Float32Array(n * 2); // unit normal scaled by the mitre factor
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2];
    const z = pts[i * 2 + 1];
    let ax = 0;
    let az = 0;
    let bx = 0;
    let bz = 0;
    if (i > 0) {
      ax = x - pts[i * 2 - 2];
      az = z - pts[i * 2 - 1];
      const l = Math.hypot(ax, az) || 1;
      ax /= l;
      az /= l;
    }
    if (i < n - 1) {
      bx = pts[i * 2 + 2] - x;
      bz = pts[i * 2 + 3] - z;
      const l = Math.hypot(bx, bz) || 1;
      bx /= l;
      bz /= l;
    }
    if (i === 0) [ax, az] = [bx, bz];
    if (i === n - 1) [bx, bz] = [ax, az];
    let tx = ax + bx;
    let tz = az + bz;
    const tl = Math.hypot(tx, tz);
    if (tl < 1e-4) {
      tx = ax;
      tz = az;
    } else {
      tx /= tl;
      tz /= tl;
    }
    // left normal of the tangent; the mitre grows as the corner sharpens, capped at 2.4
    const cos = Math.max(tx * ax + tz * az, 0.42);
    out[i * 2] = -tz / cos;
    out[i * 2 + 1] = tx / cos;
  }
  return out;
}

/**
 * A strip along a polyline, flat at height y. `shift` moves its centre line sideways (lane
 * lines); `from`/`to` trim it in metres from each end.
 */
export function ribbon(batch, pts, half, y, tile, col, { shift = 0, from = 0, to = 0 } = {}) {
  const n = pts.length / 2;
  if (n < 2) return;
  const off = offsets(pts);
  let line = pts;
  let side = off;
  if (from > 0 || to > 0) {
    const cut = trim(pts, off, from, to);
    if (!cut) return;
    line = cut.pts;
    side = cut.off;
  }
  const m = line.length / 2;
  const base = batch.vertexCount;
  for (let i = 0; i < m; i++) {
    const cx = line[i * 2] + side[i * 2] * shift;
    const cz = line[i * 2 + 1] + side[i * 2 + 1] * shift;
    const lx = cx + side[i * 2] * half;
    const lz = cz + side[i * 2 + 1] * half;
    const rx = cx - side[i * 2] * half;
    const rz = cz - side[i * 2 + 1] * half;
    batch.v(lx, y, lz, 0, 1, 0, lx / tile, lz / tile, col);
    batch.v(rx, y, rz, 0, 1, 0, rx / tile, rz / tile, col);
  }
  for (let i = 0; i < m - 1; i++) {
    const a = base + i * 2;
    batch.triUp(a, a + 1, a + 2);
    batch.triUp(a + 1, a + 3, a + 2);
  }
}

/** Cut a polyline to [from, length - to] by arc length, carrying its side offsets along. */
function trim(pts, off, from, to) {
  const n = pts.length / 2;
  const len = [0];
  for (let i = 1; i < n; i++) len.push(len[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]));
  const total = len[n - 1];
  const a = from;
  const b = total - to;
  if (b - a < 1) return null;
  const outP = [];
  const outO = [];
  const at = (s) => {
    let i = 1;
    while (i < n - 1 && len[i] < s) i++;
    const k = (s - len[i - 1]) / Math.max(len[i] - len[i - 1], 1e-6);
    outP.push(pts[i * 2 - 2] + (pts[i * 2] - pts[i * 2 - 2]) * k, pts[i * 2 - 1] + (pts[i * 2 + 1] - pts[i * 2 - 1]) * k);
    // on a straight piece the offset is the piece's own normal
    const dx = pts[i * 2] - pts[i * 2 - 2];
    const dz = pts[i * 2 + 1] - pts[i * 2 - 1];
    const l = Math.hypot(dx, dz) || 1;
    outO.push(-dz / l, dx / l);
  };
  at(a);
  for (let i = 1; i < n - 1; i++) {
    if (len[i] > a + 0.05 && len[i] < b - 0.05) {
      outP.push(pts[i * 2], pts[i * 2 + 1]);
      outO.push(off[i * 2], off[i * 2 + 1]);
    }
  }
  at(b);
  return { pts: outP, off: outO };
}

/** Dashes along a polyline: `dash` metres on, `gap` metres off. */
export function dashes(batch, pts, half, y, col, { shift = 0, dash = 3, gap = 6, from = 0, to = 0 } = {}) {
  const n = pts.length / 2;
  let travelled = 0;
  let total = 0;
  for (let i = 1; i < n; i++) total += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  for (let i = 0; i < n - 1; i++) {
    const ax = pts[i * 2];
    const az = pts[i * 2 + 1];
    const dx = pts[i * 2 + 2] - ax;
    const dz = pts[i * 2 + 3] - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.01) continue;
    const ux = dx / len;
    const uz = dz / len;
    const nx = -uz;
    const nz = ux;
    const period = dash + gap;
    let s = Math.ceil((travelled - dash) / period) * period - travelled;
    for (; s < len; s += period) {
      const s0 = Math.max(s, 0);
      const s1 = Math.min(s + dash, len);
      if (s1 - s0 < 0.4) continue;
      if (travelled + s0 < from || travelled + s1 > total - to) continue;
      const base = batch.vertexCount;
      for (const [t, w] of [[s0, half], [s0, -half], [s1, -half], [s1, half]]) {
        const x = ax + ux * t + nx * (shift + w);
        const z = az + uz * t + nz * (shift + w);
        batch.v(x, y, z, 0, 1, 0, 0, 0, col);
      }
      batch.triUp(base, base + 1, base + 2);
      batch.triUp(base, base + 2, base + 3);
    }
    travelled += len;
  }
}

export function disc(batch, x, z, r, y, tile, col, segments = 12) {
  const base = batch.vertexCount;
  batch.v(x, y, z, 0, 1, 0, x / tile, z / tile, col);
  for (let k = 0; k < segments; k++) {
    const a = (k / segments) * Math.PI * 2;
    const px = x + Math.cos(a) * r;
    const pz = z + Math.sin(a) * r;
    batch.v(px, y, pz, 0, 1, 0, px / tile, pz / tile, col);
  }
  for (let k = 0; k < segments; k++) batch.triUp(base, base + 1 + k, base + 1 + ((k + 1) % segments));
}

/**
 * Walls of a ring from y0 to y1. Each face is laid out in whole bays and storeys, so no window
 * is ever cut by a corner; a face too short for a bay stays blank.
 * @param {boolean} solidInside true for an outer ring, false for a courtyard (hole)
 * @param {(i:number, a:number[], b:number[], n:number[])=>boolean} [skip] return true to leave a face out
 */
export function walls(batch, ring, y0, y1, { bay = 3.4, storey = 3.1, col, solidInside = true, skip = null, blankU = 0.02, metric = 0, metricV = metric } = {}) {
  const n = ring.length / 2;
  const sign = ringArea(ring) > 0 === solidInside ? 1 : -1;
  const h = y1 - y0;
  const storeys = Math.max(1, Math.round(h / storey));
  let run = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[i * 2];
    const az = ring[i * 2 + 1];
    const bx = ring[j * 2];
    const bz = ring[j * 2 + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const nx = (dz / len) * sign;
    const nz = (-dx / len) * sign;
    if (skip && skip(i, [ax, az], [bx, bz], [nx, nz])) continue;
    let u0 = 0;
    let u1;
    let v1;
    if (metric) {
      // continuous cover in metres (brick, mosaic): runs on round the corner
      u0 = run / metric;
      u1 = (run + len) / metric;
      v1 = h / metricV;
      run += len;
    } else {
      const bays = Math.round(len / bay);
      u1 = bays >= 1 ? bays : blankU;
      v1 = storeys;
    }
    const v0 = metric ? y0 / metricV : 0;
    const base = batch.vertexCount;
    // seen from outside: a is on the right when the ring runs with `sign`
    batch.v(ax, y0, az, nx, 0, nz, u0, v0, col);
    batch.v(bx, y0, bz, nx, 0, nz, u1, v0, col);
    batch.v(bx, y1, bz, nx, 0, nz, u1, v0 + v1, col);
    batch.v(ax, y1, az, nx, 0, nz, u0, v0 + v1, col);
    if (sign > 0) batch.quad(base, base + 3, base + 2, base + 1);
    else batch.quad(base, base + 1, base + 2, base + 3);
  }
}

/**
 * A triangle given by three vertex indices, wound so that it faces along (nx, ny, nz).
 * For surfaces built in their own plane, where working out the winding by hand invites mistakes.
 */
export function triFacing(batch, a, b, c, nx, ny, nz) {
  const p = batch.p;
  const ux = p[b * 3] - p[a * 3];
  const uy = p[b * 3 + 1] - p[a * 3 + 1];
  const uz = p[b * 3 + 2] - p[a * 3 + 2];
  const vx = p[c * 3] - p[a * 3];
  const vy = p[c * 3 + 1] - p[a * 3 + 1];
  const vz = p[c * 3 + 2] - p[a * 3 + 2];
  const dot = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
  if (dot >= 0) batch.i.push(a, b, c);
  else batch.i.push(a, c, b);
}

/**
 * A band of a surface of revolution about the vertical through (cx, cz): radius r0 at y0 to r1
 * at y1. Faces outwards. u runs `uRep` times round, v from v0 to v1.
 */
export function ringStrip(batch, cx, cz, y0, r0, y1, r1, segments, uRep, v0, v1, col) {
  const base = batch.vertexCount;
  const slope = (r0 - r1) / Math.max(y1 - y0, 1e-6); // normal tilts up where the band narrows
  const nl = Math.hypot(1, slope);
  for (let k = 0; k <= segments; k++) {
    const a = (k / segments) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    batch.v(cx + c * r0, y0, cz + s * r0, c / nl, slope / nl, s / nl, (k / segments) * uRep, v0, col);
    batch.v(cx + c * r1, y1, cz + s * r1, c / nl, slope / nl, s / nl, (k / segments) * uRep, v1, col);
  }
  for (let k = 0; k < segments; k++) {
    const i = base + k * 2;
    const a = (k + 0.5) / segments * Math.PI * 2;
    triFacing(batch, i, i + 1, i + 2, Math.cos(a), slope, Math.sin(a));
    triFacing(batch, i + 1, i + 3, i + 2, Math.cos(a), slope, Math.sin(a));
  }
}

/** Point in a flat x,z ring. */
export function inRing(x, z, r) {
  let inside = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const az = r[i * 2 + 1];
    const bz = r[j * 2 + 1];
    if (az > z !== bz > z && x < ((r[j * 2] - r[i * 2]) * (z - az)) / (bz - az) + r[i * 2]) inside = !inside;
  }
  return inside;
}
