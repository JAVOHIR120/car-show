import { Vector3 } from 'three';

/**
 * Find the real axle of a wheel from its geometry.
 *
 * Car models carry camber and toe: the wheel is not square to the car. If such a wheel is spun
 * about the car's sideways axis it wobbles in and out once per turn. A wheel is a body of
 * revolution, and its width (extent along a direction) is smallest exactly along its own axis,
 * so the axle is found by minimising that width. Only the tyre band (outer radii) is measured,
 * so hub caps or stubs sticking out along the axis cannot flatten the minimum.
 */

const MAX_POINTS = 24000;

/**
 * Vertex positions of the given objects in `root` space, sub-sampled.
 * Indexed geometry contributes only the vertices its index uses (pieces cut from a shared
 * mesh keep the whole vertex buffer).
 */
export function collectPoints(objects, root) {
  const meshes = [];
  for (const o of objects) o.traverse((c) => c.isMesh && meshes.push(c));
  root.updateWorldMatrix(true, false);
  const inverseRoot = root.matrixWorld.clone().invert();

  let total = 0;
  const used = meshes.map((mesh) => {
    const position = mesh.geometry.getAttribute('position');
    const index = mesh.geometry.getIndex();
    if (!index) {
      total += position.count;
      return null;
    }
    const mark = new Uint8Array(position.count);
    let n = 0;
    for (let i = 0; i < index.count; i++) {
      const k = index.getX(i);
      if (!mark[k]) {
        mark[k] = 1;
        n++;
      }
    }
    total += n;
    return mark;
  });

  const stride = Math.max(1, Math.ceil(total / MAX_POINTS));
  const out = [];
  const v = new Vector3();
  let counter = 0;
  meshes.forEach((mesh, m) => {
    mesh.updateWorldMatrix(true, false);
    const toRoot = inverseRoot.clone().multiply(mesh.matrixWorld);
    const position = mesh.geometry.getAttribute('position');
    const mark = used[m];
    for (let i = 0; i < position.count; i++) {
      if (mark && !mark[i]) continue;
      if (counter++ % stride) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(toRoot);
      out.push(v.x, v.y, v.z);
    }
  });
  return Float32Array.from(out);
}

/** Width of the point set along the unit direction (ax, ay, az). */
function width(pts, ax, ay, az) {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    const d = pts[i] * ax + pts[i + 1] * ay + pts[i + 2] * az;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  return hi - lo;
}

/** Pattern search for the direction of smallest width, starting from `start` (unit vector). */
function narrowest(pts, start) {
  // Two directions square to the start give the search plane.
  const u = new Vector3(0, 1, 0);
  u.addScaledVector(start, -u.dot(start)).normalize();
  const w = new Vector3().crossVectors(start, u);
  const dir = new Vector3();
  const at = (a, b) => {
    dir.copy(start).addScaledVector(u, a).addScaledVector(w, b).normalize();
    return width(pts, dir.x, dir.y, dir.z);
  };
  let a = 0;
  let b = 0;
  let best = at(0, 0);
  for (let step = 0.08; step > 1.5e-5; step *= 0.5) {
    let improved = true;
    let guard = 0;
    while (improved && guard++ < 64) {
      improved = false;
      for (const [da, db] of [
        [step, 0],
        [-step, 0],
        [0, step],
        [0, -step],
      ]) {
        const e = at(a + da, b + db);
        if (e < best - 1e-7) {
          best = e;
          a += da;
          b += db;
          improved = true;
        }
      }
    }
  }
  return new Vector3().copy(start).addScaledVector(u, a).addScaledVector(w, b).normalize();
}

/**
 * @param {Float32Array} pts wheel vertices in the car's frame (x sideways, y up, z forward)
 * @returns {{centre: Vector3, axle: Vector3, radius: number, bottom: number, camberDeg: number, toeDeg: number}}
 */
export function fitWheel(pts) {
  const sideways = new Vector3(1, 0, 0);
  // First pass on everything, to learn roughly where the tyre is.
  let axle = narrowest(pts, sideways);
  let frame = planeFrame(pts, axle);

  // Second pass on the tyre band only.
  const band = [];
  const limit = 0.72 * frame.radius;
  for (let i = 0; i < pts.length; i += 3) {
    const dx = pts[i] - frame.centre.x;
    const dy = pts[i + 1] - frame.centre.y;
    const dz = pts[i + 2] - frame.centre.z;
    const along = dx * axle.x + dy * axle.y + dz * axle.z;
    const r2 = dx * dx + dy * dy + dz * dz - along * along;
    if (r2 > limit * limit) band.push(pts[i], pts[i + 1], pts[i + 2]);
  }
  if (band.length >= 600) {
    const tyre = Float32Array.from(band);
    axle = narrowest(tyre, axle);
    frame = planeFrame(tyre, axle);
  }
  if (axle.x < 0) axle.negate();

  let bottom = Infinity;
  for (let i = 1; i < pts.length; i += 3) if (pts[i] < bottom) bottom = pts[i];

  return {
    centre: frame.centre,
    axle,
    radius: frame.radius,
    bottom,
    camberDeg: (Math.asin(axle.y) * 180) / Math.PI,
    toeDeg: (Math.atan2(axle.z, axle.x) * 180) / Math.PI,
  };
}

/**
 * How a single spinning part sits on the axle. Measured in the spinner's own space, where the
 * axle is the X axis through the origin.
 * @returns {{offY:number, offZ:number, radius:number, round:boolean}} centre offset (m), outer radius,
 *          and whether the part is a full ring (a disc, a tyre, a rim lip) rather than a spoke set
 */
export function partOnAxle(mesh, spinner) {
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.getIndex();
  spinner.updateWorldMatrix(true, false);
  mesh.updateWorldMatrix(true, false);
  const m = spinner.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const count = index ? index.count : position.count;
  const stride = Math.max(1, Math.floor(count / 12000));
  const v = new Vector3();
  const ys = [];
  const zs = [];
  let yLo = Infinity;
  let yHi = -Infinity;
  let zLo = Infinity;
  let zHi = -Infinity;
  for (let i = 0; i < count; i += stride) {
    v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(m);
    ys.push(v.y);
    zs.push(v.z);
    if (v.y < yLo) yLo = v.y;
    if (v.y > yHi) yHi = v.y;
    if (v.z < zLo) zLo = v.z;
    if (v.z > zHi) zHi = v.z;
  }
  const offY = (yLo + yHi) / 2;
  const offZ = (zLo + zHi) / 2;
  // Outer radius per 10 degree sector, around the part's own centre.
  const SECTORS = 36;
  const outer = new Float64Array(SECTORS);
  for (let i = 0; i < ys.length; i++) {
    const dy = ys[i] - offY;
    const dz = zs[i] - offZ;
    const s = Math.min(SECTORS - 1, Math.floor(((Math.atan2(dz, dy) + Math.PI) / (2 * Math.PI)) * SECTORS));
    const r = Math.hypot(dy, dz);
    if (r > outer[s]) outer[s] = r;
  }
  const radius = Math.max(...outer);
  const smallest = Math.min(...outer);
  return { offY, offZ, radius, round: radius > 0 && radius - smallest < 0.05 * radius };
}

/**
 * Strength of every rotational order (3..40) of the wheel's pattern between hub and tyre:
 * how strongly the vertex density repeats that many times per turn.
 * @returns {{order:number, strength:number}[]} strongest first; empty when there is too little to measure
 */
export function spokeSpectrum(pts, fit) {
  const { centre, axle, radius } = fit;
  const u = new Vector3(0, 1, 0);
  u.addScaledVector(axle, -u.dot(axle)).normalize();
  const w = new Vector3().crossVectors(axle, u);
  const BINS = 720;
  const hist = new Float64Array(BINS);
  let n = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const dx = pts[i] - centre.x;
    const dy = pts[i + 1] - centre.y;
    const dz = pts[i + 2] - centre.z;
    const pu = dx * u.x + dy * u.y + dz * u.z;
    const pw = dx * w.x + dy * w.y + dz * w.z;
    const r = Math.hypot(pu, pw);
    if (r < 0.3 * radius || r > 0.86 * radius) continue;
    hist[Math.min(BINS - 1, Math.floor(((Math.atan2(pw, pu) + Math.PI) / (2 * Math.PI)) * BINS))]++;
    n++;
  }
  if (n < 400) return [];
  const mean = n / BINS;
  const out = [];
  for (let order = 3; order <= 40; order++) {
    let re = 0;
    let im = 0;
    for (let b = 0; b < BINS; b++) {
      const phase = (2 * Math.PI * order * b) / BINS;
      re += (hist[b] - mean) * Math.cos(phase);
      im += (hist[b] - mean) * Math.sin(phase);
    }
    out.push({ order, strength: Math.hypot(re, im) / n });
  }
  return out.sort((p, q) => q.strength - p.strength);
}

/**
 * The patterns that can strobe when the wheel turns: the main spoke count and, when there is
 * one, a finer ring (twin spokes, rim bolts).
 * @returns {{spokes:number, finest:number}} 0 when the wheel shows no clear pattern
 */
export function spokeCount(pts, fit) {
  const spectrum = spokeSpectrum(pts, fit);
  if (!spectrum.length || spectrum[0].strength < 0.04) return { spokes: 0, finest: 0 };
  const strong = spectrum.filter((s) => s.strength >= 0.45 * spectrum[0].strength);
  // The lowest strong order is the spoke count (higher strong orders are its multiples or bolts).
  const spokes = Math.min(...strong.map((s) => s.order));
  const finest = Math.max(...strong.map((s) => s.order));
  return { spokes, finest };
}

/** Centre and radius of the wheel measured in its own plane (square to the axle). */
function planeFrame(pts, axle) {
  const u = new Vector3(0, 1, 0);
  u.addScaledVector(axle, -u.dot(axle)).normalize();
  const v = new Vector3().crossVectors(axle, u);
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i];
    const y = pts[i + 1];
    const z = pts[i + 2];
    const c = [x * axle.x + y * axle.y + z * axle.z, x * u.x + y * u.y + z * u.z, x * v.x + y * v.y + z * v.z];
    for (let k = 0; k < 3; k++) {
      if (c[k] < lo[k]) lo[k] = c[k];
      if (c[k] > hi[k]) hi[k] = c[k];
    }
  }
  const mid = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const centre = new Vector3().addScaledVector(axle, mid[0]).addScaledVector(u, mid[1]).addScaledVector(v, mid[2]);
  const radius = (hi[1] - lo[1] + (hi[2] - lo[2])) / 4;
  return { centre, radius };
}
