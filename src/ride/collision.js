// What the car and the camera can run into: every building outline of the map (courtyards
// included), the mapped walls, tree trunks and lamp posts. Plus the lookup "which street am I on".
// All in the flat x,z plane, on a uniform grid.

const CELL = 24;

export class CityIndex {
  constructor(bounds) {
    this.bounds = bounds;
    this.cols = Math.ceil((bounds.maxX - bounds.minX) / CELL) + 1;
    this.rows = Math.ceil((bounds.maxZ - bounds.minZ) / CELL) + 1;
    this.segs = []; // ax, az, bx, bz per segment
    this.circles = []; // x, z, r
    this._segCells = new Map();
    this._fenceCells = new Map(); // low edges: they stop the car, the camera sees over them
    this._circleCells = new Map();
    this._roadCells = new Map();
    this.roads = [];
  }

  _cell(x, z) {
    const ix = Math.floor((x - this.bounds.minX) / CELL);
    const iz = Math.floor((z - this.bounds.minZ) / CELL);
    return ix + iz * 4096;
  }

  _put(map, minX, minZ, maxX, maxZ, id) {
    const b = this.bounds;
    const x0 = Math.floor((minX - b.minX) / CELL);
    const x1 = Math.floor((maxX - b.minX) / CELL);
    const z0 = Math.floor((minZ - b.minZ) / CELL);
    const z1 = Math.floor((maxZ - b.minZ) / CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = ix + iz * 4096;
        let list = map.get(k);
        if (!list) map.set(k, (list = []));
        list.push(id);
      }
    }
  }

  addSegment(ax, az, bx, bz, low = false) {
    const id = this.segs.length / 4;
    this.segs.push(ax, az, bx, bz);
    this._put(low ? this._fenceCells : this._segCells, Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), id);
  }

  /** A closed outline the car may not cross, with nothing tall on it (the rim of a scan). */
  addFence(ring) {
    const n = ring.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) this.addSegment(ring[j * 2], ring[j * 2 + 1], ring[i * 2], ring[i * 2 + 1], true);
  }

  addRing(ring) {
    const n = ring.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) this.addSegment(ring[j * 2], ring[j * 2 + 1], ring[i * 2], ring[i * 2 + 1]);
  }

  addLine(pts) {
    for (let i = 0; i < pts.length / 2 - 1; i++) this.addSegment(pts[i * 2], pts[i * 2 + 1], pts[i * 2 + 2], pts[i * 2 + 3]);
  }

  addCircle(x, z, r) {
    const id = this.circles.length / 3;
    this.circles.push(x, z, r);
    this._put(this._circleCells, x - r, z - r, x + r, z + r, id);
  }

  addRoad(road) {
    const id = this.roads.length;
    this.roads.push(road);
    const p = road.pts;
    const half = road.width / 2 + 2;
    for (let i = 0; i < p.length / 2 - 1; i++) {
      this._put(
        this._roadCells,
        Math.min(p[i * 2], p[i * 2 + 2]) - half,
        Math.min(p[i * 2 + 1], p[i * 2 + 3]) - half,
        Math.max(p[i * 2], p[i * 2 + 2]) + half,
        Math.max(p[i * 2 + 1], p[i * 2 + 3]) + half,
        id * 4096 + i,
      );
    }
  }

  /**
   * Push a circle out of everything solid.
   * @param {{x:number, z:number}} c moved in place
   * @returns {{nx:number, nz:number, depth:number}|null} the deepest contact, normal pointing away from the obstacle
   */
  resolve(c, r) {
    let hit = null;
    for (let pass = 0; pass < 3; pass++) {
      let moved = false;
      const b = this.bounds;
      const x0 = Math.floor((c.x - r - b.minX) / CELL);
      const x1 = Math.floor((c.x + r - b.minX) / CELL);
      const z0 = Math.floor((c.z - r - b.minZ) / CELL);
      const z1 = Math.floor((c.z + r - b.minZ) / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = ix + iz * 4096;
          for (const segs of [this._segCells.get(k), this._fenceCells.get(k)]) {
            if (!segs) continue;
            for (const id of segs) {
              const s = this.segs;
              const ax = s[id * 4];
              const az = s[id * 4 + 1];
              const dx = s[id * 4 + 2] - ax;
              const dz = s[id * 4 + 3] - az;
              const l2 = dx * dx + dz * dz;
              const t = l2 ? Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / l2)) : 0;
              const px = c.x - (ax + dx * t);
              const pz = c.z - (az + dz * t);
              const d = Math.hypot(px, pz);
              if (d >= r || d < 1e-6) continue;
              const depth = r - d;
              c.x += (px / d) * depth;
              c.z += (pz / d) * depth;
              moved = true;
              if (!hit || depth > hit.depth) hit = { nx: px / d, nz: pz / d, depth };
            }
          }
          const circles = this._circleCells.get(k);
          if (circles) {
            for (const id of circles) {
              const q = this.circles;
              const px = c.x - q[id * 3];
              const pz = c.z - q[id * 3 + 1];
              const rr = r + q[id * 3 + 2];
              const d = Math.hypot(px, pz);
              if (d >= rr || d < 1e-6) continue;
              const depth = rr - d;
              c.x += (px / d) * depth;
              c.z += (pz / d) * depth;
              moved = true;
              if (!hit || depth > hit.depth) hit = { nx: px / d, nz: pz / d, depth };
            }
          }
        }
      }
      if (!moved) break;
    }
    return hit;
  }

  /**
   * Push the car's footprint (a box: centre, forward direction, half length, half width) out of
   * everything solid. Walls and outlines are tested with separating axes against the box, so its
   * corners stay out of them too (three circles along the body left the corners 0.4 m inside a
   * wall); trunks and posts as circles against the box.
   * @param {{x:number, z:number}} c the centre, moved in place
   * @returns {{nx:number, nz:number, depth:number}|null} the deepest contact, normal pointing away from the obstacle
   */
  resolveBox(c, fx, fz, hl, hw) {
    let hit = null;
    const wx = -fz; // the box's sideways direction
    const wz = fx;
    const reach = Math.hypot(hl, hw);
    for (let pass = 0; pass < 4; pass++) {
      let best = null;
      const b = this.bounds;
      const x0 = Math.floor((c.x - reach - b.minX) / CELL);
      const x1 = Math.floor((c.x + reach - b.minX) / CELL);
      const z0 = Math.floor((c.z - reach - b.minZ) / CELL);
      const z1 = Math.floor((c.z + reach - b.minZ) / CELL);
      for (let ix = x0; ix <= x1; ix++) {
        for (let iz = z0; iz <= z1; iz++) {
          const k = ix + iz * 4096;
          for (const segs of [this._segCells.get(k), this._fenceCells.get(k)]) {
            if (!segs) continue;
            for (const id of segs) {
              const s = this.segs;
              const ax = s[id * 4];
              const az = s[id * 4 + 1];
              const bx = s[id * 4 + 2];
              const bz = s[id * 4 + 3];
              const dx = bx - ax;
              const dz = bz - az;
              const len = Math.hypot(dx, dz);
              if (len < 1e-6) continue;
              // quick reject: the segment's nearest point further than the box's reach
              const t = Math.max(0, Math.min(1, ((c.x - ax) * dx + (c.z - az) * dz) / (len * len)));
              if (Math.hypot(c.x - ax - dx * t, c.z - az - dz * t) > reach) continue;
              // separating axes: the box's two and the segment's normal
              let depth = Infinity;
              let nx = 0;
              let nz = 0;
              for (const [ux, uz] of [[fx, fz], [wx, wz], [-dz / len, dx / len]]) {
                const cb = c.x * ux + c.z * uz;
                const rb = hl * Math.abs(fx * ux + fz * uz) + hw * Math.abs(wx * ux + wz * uz);
                const pa = ax * ux + az * uz;
                const pb = bx * ux + bz * uz;
                const lo = Math.min(pa, pb);
                const hi = Math.max(pa, pb);
                if (cb + rb <= lo || cb - rb >= hi) {
                  depth = 0;
                  break;
                }
                // out on the side the box's centre is on
                const up = hi - (cb - rb);
                const down = cb + rb - lo;
                const centre = (lo + hi) / 2;
                const d = cb >= centre ? up : down;
                if (d < depth) {
                  depth = d;
                  nx = cb >= centre ? ux : -ux;
                  nz = cb >= centre ? uz : -uz;
                }
              }
              if (depth > 1e-5 && (!best || depth > best.depth)) best = { nx, nz, depth };
            }
          }
          const circles = this._circleCells.get(k);
          if (!circles) continue;
          for (const id of circles) {
            const q = this.circles;
            const px = q[id * 3] - c.x;
            const pz = q[id * 3 + 1] - c.z;
            const r = q[id * 3 + 2];
            // the circle's centre in the box's own axes, and the nearest point of the box
            const lu = px * fx + pz * fz;
            const lw = px * wx + pz * wz;
            const cu = Math.max(-hl, Math.min(hl, lu));
            const cw = Math.max(-hw, Math.min(hw, lw));
            const ex = lu - cu;
            const ew = lw - cw;
            const d = Math.hypot(ex, ew);
            let depth;
            let nu;
            let nw;
            if (d > 1e-6) {
              if (d >= r) continue;
              depth = r - d;
              nu = -ex / d;
              nw = -ew / d;
            } else {
              // the centre inside the box: out along the shorter way
              const ou = hl - Math.abs(lu);
              const ow = hw - Math.abs(lw);
              if (ou < ow) {
                depth = ou + r;
                nu = -Math.sign(lu || 1);
                nw = 0;
              } else {
                depth = ow + r;
                nu = 0;
                nw = -Math.sign(lw || 1);
              }
            }
            const nx = nu * fx + nw * wx;
            const nz = nu * fz + nw * wz;
            if (!best || depth > best.depth) best = { nx, nz, depth };
          }
        }
      }
      if (!best) break;
      c.x += best.nx * best.depth;
      c.z += best.nz * best.depth;
      if (!hit || best.depth > hit.depth) hit = best;
    }
    return hit;
  }

  /** First thing a straight line from a to b meets: the fraction of the way, or 1 when clear. */
  sight(ax, az, bx, bz) {
    let best = 1;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / CELL));
    const seen = new Set();
    for (let s = 0; s <= steps; s++) {
      const k = this._cell(ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps);
      if (seen.has(k)) continue;
      seen.add(k);
      const segs = this._segCells.get(k);
      if (!segs) continue;
      for (const id of segs) {
        const q = this.segs;
        const cx = q[id * 4];
        const cz = q[id * 4 + 1];
        const ex = q[id * 4 + 2] - cx;
        const ez = q[id * 4 + 3] - cz;
        const rx = bx - ax;
        const rz = bz - az;
        const den = rx * ez - rz * ex;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - ax) * ez - (cz - az) * ex) / den;
        const u = ((cx - ax) * rz - (cz - az) * rx) / den;
        if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
      }
    }
    return best;
  }

  /** The road under a point: the nearest centre line within its own width. */
  roadAt(x, z) {
    const list = this._roadCells.get(this._cell(x, z));
    if (!list) return null;
    let best = null;
    let bestD = Infinity;
    for (const code of list) {
      const road = this.roads[Math.floor(code / 4096)];
      const i = code % 4096;
      const p = road.pts;
      const ax = p[i * 2];
      const az = p[i * 2 + 1];
      const dx = p[i * 2 + 2] - ax;
      const dz = p[i * 2 + 3] - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t) - road.width / 2;
      // a named street wins over a nameless service way next to it
      const score = d + (road.name < 0 ? 3 : 0) + road.kind * 0.4;
      if (d < 2.5 && score < bestD) {
        bestD = score;
        best = road;
      }
    }
    return best;
  }
}
