// The satnav: the city's streets as a graph, the quickest way along them, the next instruction
// and the voice that gives it. Streets come from the map (OpenStreetMap): where two of them
// share a point, they meet; one-way streets are driven one way only.
import { ROAD } from './cityData.js';

// typical speeds by kind of street (m/s): the route takes the quickest way, not the shortest
const SPEED = [15, 13, 11.5, 8.5, 5.5];
const CELL = 80; // m, the grid that finds the nearest street
const OFF_ROUTE = 28; // m from the route before it is worked out again

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** A binary heap of [cost, id] for the search. */
class Heap {
  constructor() {
    this.c = [];
    this.i = [];
  }
  get size() {
    return this.c.length;
  }
  push(cost, id) {
    const c = this.c;
    const i = this.i;
    c.push(cost);
    i.push(id);
    let k = c.length - 1;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (c[p] <= cost) break;
      c[k] = c[p];
      i[k] = i[p];
      k = p;
    }
    c[k] = cost;
    i[k] = id;
  }
  pop() {
    const c = this.c;
    const i = this.i;
    const top = i[0];
    const lc = c.pop();
    const li = i.pop();
    if (c.length) {
      let k = 0;
      const n = c.length;
      for (;;) {
        let m = 2 * k + 1;
        if (m >= n) break;
        if (m + 1 < n && c[m + 1] < c[m]) m++;
        if (c[m] >= lc) break;
        c[k] = c[m];
        i[k] = i[m];
        k = m;
      }
      c[k] = lc;
      i[k] = li;
    }
    return top;
  }
}

export class RoadGraph {
  /** @param {object} data the city (cityData.js) */
  constructor(data) {
    this.names = data.names;
    const ids = new Map();
    const xs = [];
    const zs = [];
    const node = (x, z) => {
      const k = `${Math.round(x * 4)},${Math.round(z * 4)}`;
      let id = ids.get(k);
      if (id === undefined) {
        id = xs.length;
        ids.set(k, id);
        xs.push(x);
        zs.push(z);
      }
      return id;
    };
    // edges: from, to, length, time, road
    const ef = [];
    const et = [];
    const el = [];
    const ew = [];
    const er = [];
    this.roads = data.roads;
    this.segs = []; // [a, b, road] for the nearest search, both ways once
    data.roads.forEach((r, ri) => {
      if (r.kind > ROAD.service) return;
      const p = r.pts;
      let prev = node(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) {
        const cur = node(p[i], p[i + 1]);
        if (cur === prev) continue;
        const len = Math.hypot(xs[cur] - xs[prev], zs[cur] - zs[prev]);
        const time = len / SPEED[r.kind];
        ef.push(prev);
        et.push(cur);
        el.push(len);
        ew.push(time);
        er.push(ri);
        if (!r.oneway) {
          ef.push(cur);
          et.push(prev);
          el.push(len);
          ew.push(time);
          er.push(ri);
        }
        this.segs.push([prev, cur, ri]);
        prev = cur;
      }
    });
    this.x = Float64Array.from(xs);
    this.z = Float64Array.from(zs);
    const n = xs.length;
    // adjacency in compressed rows
    const start = new Int32Array(n + 1);
    for (const f of ef) start[f + 1]++;
    for (let i = 0; i < n; i++) start[i + 1] += start[i];
    const fill = start.slice(0, n);
    const m = ef.length;
    this.to = new Int32Array(m);
    this.len = new Float32Array(m);
    this.time = new Float32Array(m);
    this.road = new Int32Array(m);
    for (let e = 0; e < m; e++) {
      const k = fill[ef[e]]++;
      this.to[k] = et[e];
      this.len[k] = el[e];
      this.time[k] = ew[e];
      this.road[k] = er[e];
    }
    this.start = start;
    // how many streets meet at each point (a junction has three or more)
    this.degree = new Uint8Array(n);
    for (const [a, b] of this.segs) {
      this.degree[a] = Math.min(255, this.degree[a] + 1);
      this.degree[b] = Math.min(255, this.degree[b] + 1);
    }
    // the grid of segments
    const b = data.bounds;
    this.minX = b.minX;
    this.minZ = b.minZ;
    this.cols = Math.ceil((b.maxX - b.minX) / CELL) + 1;
    this.grid = new Map();
    this.segs.forEach(([a, c], i) => {
      const x0 = Math.min(xs[a], xs[c]);
      const x1 = Math.max(xs[a], xs[c]);
      const z0 = Math.min(zs[a], zs[c]);
      const z1 = Math.max(zs[a], zs[c]);
      for (let ix = Math.floor((x0 - b.minX) / CELL); ix <= Math.floor((x1 - b.minX) / CELL); ix++) {
        for (let iz = Math.floor((z0 - b.minZ) / CELL); iz <= Math.floor((z1 - b.minZ) / CELL); iz++) {
          const k = ix + iz * this.cols;
          let list = this.grid.get(k);
          if (!list) this.grid.set(k, (list = []));
          list.push(i);
        }
      }
    });
  }

  /**
   * The nearest point on a street: segment, position along it (0..1), the point, the distance.
   * @param {number} [maxKind] the smallest kind of street that counts (ROAD.*)
   */
  nearest(x, z, reach = 240, maxKind = ROAD.service) {
    let best = null;
    let bd = reach;
    const r = Math.ceil(reach / CELL);
    const cx = Math.floor((x - this.minX) / CELL);
    const cz = Math.floor((z - this.minZ) / CELL);
    const seen = new Set();
    for (let ix = cx - r; ix <= cx + r; ix++) {
      for (let iz = cz - r; iz <= cz + r; iz++) {
        const list = this.grid.get(ix + iz * this.cols);
        if (!list) continue;
        for (const i of list) {
          if (seen.has(i)) continue;
          seen.add(i);
          const [a, b, ri] = this.segs[i];
          if (this.roads[ri].kind > maxKind) continue;
          const ax = this.x[a];
          const az = this.z[a];
          const dx = this.x[b] - ax;
          const dz = this.z[b] - az;
          const L2 = dx * dx + dz * dz || 1;
          const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L2));
          const px = ax + dx * t;
          const pz = az + dz * t;
          const d = Math.hypot(x - px, z - pz);
          if (d < bd) {
            bd = d;
            best = { seg: i, t, x: px, z: pz, dist: d };
          }
        }
      }
    }
    return best;
  }

  /** Whether the street of a segment may be driven from a to b, and from b to a. */
  _ways(seg) {
    const [a, b, ri] = this.segs[seg];
    const one = this.roads[ri].oneway;
    return { a, b, ri, forward: true, backward: !one };
  }

  /**
   * The quickest way from a car (position and heading) to a point.
   * @returns {{pts: number[], roads: number[], length: number, steps: object[]} | null}
   */
  route(from, to) {
    // a destination is reached by a street, not by a service lane inside a yard (those are
    // often one-way loops or cut off); the start is wherever the car is
    const s = this.nearest(from.x, from.z, 120);
    if (!s) return null;
    for (const kind of [ROAD.residential, ROAD.service]) {
      // the street nearest the place, and any other within 35 m more (the far side of a dual
      // carriageway, a parallel street): the quickest of them wins
      let best = null;
      for (const g of this.nearestAll(to.x, to.z, 400, kind, 35, 4)) {
        const r = this._search(from, to, s, g);
        if (r && (!best || r.time < best.time)) best = r;
      }
      if (best) return best;
    }
    return null;
  }

  /** The nearest points on up to `count` different streets, within `slack` m of the nearest. */
  nearestAll(x, z, reach, maxKind, slack, count) {
    const first = this.nearest(x, z, reach, maxKind);
    if (!first) return [];
    const out = [first];
    const used = new Set([this.segs[first.seg][2]]);
    for (let k = 1; k < count; k++) {
      let best = null;
      let bd = first.dist + slack;
      const r = Math.ceil(bd / CELL) + 1;
      const cx = Math.floor((x - this.minX) / CELL);
      const cz = Math.floor((z - this.minZ) / CELL);
      for (let ix = cx - r; ix <= cx + r; ix++) {
        for (let iz = cz - r; iz <= cz + r; iz++) {
          for (const i of this.grid.get(ix + iz * this.cols) ?? []) {
            const [a, b, ri] = this.segs[i];
            if (used.has(ri) || this.roads[ri].kind > maxKind) continue;
            const ax = this.x[a];
            const az = this.z[a];
            const dx = this.x[b] - ax;
            const dz = this.z[b] - az;
            const L2 = dx * dx + dz * dz || 1;
            const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L2));
            const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
            if (d < bd) {
              bd = d;
              best = { seg: i, t, x: ax + dx * t, z: az + dz * t, dist: d };
            }
          }
        }
      }
      if (!best) break;
      used.add(this.segs[best.seg][2]);
      out.push(best);
    }
    return out;
  }

  _search(from, to, s, g) {
    const S = this._ways(s.seg);
    const G = this._ways(g.seg);
    const n = this.x.length;
    const START = n;
    const GOAL = n + 1;
    const cost = new Float64Array(n + 2).fill(Infinity);
    const prev = new Int32Array(n + 2).fill(-1);
    const prevRoad = new Int32Array(n + 2).fill(-1);
    const heap = new Heap();
    const segLen = Math.hypot(this.x[S.b] - this.x[S.a], this.z[S.b] - this.z[S.a]);
    const speed = SPEED[this.roads[S.ri].kind];
    // leaving the start: along the street the way the car faces costs nothing extra; turning
    // round costs half a minute
    const dirAB = Math.atan2(this.x[S.b] - this.x[S.a], this.z[S.b] - this.z[S.a]);
    const facesB = Math.abs(wrap(dirAB - from.heading)) < Math.PI / 2;
    const seed = (node, part, ok, back) => {
      if (!ok) return;
      const c = (segLen * part) / speed + (back ? 30 : 0);
      if (c < cost[node]) {
        cost[node] = c;
        prev[node] = START;
        prevRoad[node] = S.ri;
        heap.push(c + this._h(node, g), node);
      }
    };
    seed(S.b, 1 - s.t, S.forward, !facesB);
    seed(S.a, s.t, S.backward, facesB);
    // the goal: reached from either end of its segment the way the street allows
    const gLen = Math.hypot(this.x[G.b] - this.x[G.a], this.z[G.b] - this.z[G.a]);
    const gSpeed = SPEED[this.roads[G.ri].kind];
    const into = new Map();
    if (G.forward) into.set(G.a, (gLen * g.t) / gSpeed);
    if (G.backward) into.set(G.b, (gLen * (1 - g.t)) / gSpeed);
    // the same segment, straight along it
    if (s.seg === g.seg && ((g.t >= s.t && S.forward) || (g.t < s.t && S.backward))) {
      cost[GOAL] = (Math.abs(g.t - s.t) * segLen) / speed;
      prev[GOAL] = START;
      prevRoad[GOAL] = S.ri;
    }
    let iterations = 0;
    while (heap.size && iterations++ < 400000) {
      const u = heap.pop();
      if (u === GOAL) break;
      const cu = cost[u];
      if (cu >= cost[GOAL]) break;
      const end = into.get(u);
      if (end !== undefined && cu + end < cost[GOAL]) {
        cost[GOAL] = cu + end;
        prev[GOAL] = u;
        prevRoad[GOAL] = G.ri;
        heap.push(cost[GOAL], GOAL);
      }
      for (let k = this.start[u]; k < this.start[u + 1]; k++) {
        const v = this.to[k];
        const c = cu + this.time[k];
        if (c < cost[v]) {
          cost[v] = c;
          prev[v] = u;
          prevRoad[v] = this.road[k];
          heap.push(c + this._h(v, g), v);
        }
      }
    }
    if (cost[GOAL] === Infinity) return null;
    // the way back from the goal
    const chain = [];
    for (let v = prev[GOAL]; v !== START && v !== -1; v = prev[v]) chain.push(v);
    chain.reverse();
    const pts = [s.x, s.z];
    const roads = [S.ri];
    for (const v of chain) {
      pts.push(this.x[v], this.z[v]);
      roads.push(prevRoad[v]);
    }
    pts.push(g.x, g.z);
    roads.push(G.ri);
    const route = { pts, roads, nodes: [-1, ...chain, -1], length: 0, cum: [0], steps: [], to: { x: to.x, z: to.z } };
    for (let i = 2; i < pts.length; i += 2) {
      route.length += Math.hypot(pts[i] - pts[i - 2], pts[i + 1] - pts[i - 1]);
      route.cum.push(route.length);
    }
    route.steps = this._steps(route);
    route.time = cost[GOAL];
    return route;
  }

  _h(node, g) {
    return Math.hypot(this.x[node] - g.x, this.z[node] - g.z) / SPEED[0];
  }

  /** The turns along a route: where it leaves a junction at an angle. */
  _steps(route) {
    const { pts, cum, nodes, roads } = route;
    const steps = [];
    const n = pts.length / 2;
    // the direction a few metres back from point i, and a few metres on
    const dirAt = (i, sign) => {
      let j = i;
      let d = 0;
      while (d < 12 && j + sign >= 0 && j + sign < n) {
        j += sign;
        d = Math.abs(cum[j] - cum[i]);
      }
      const dx = (pts[2 * j] - pts[2 * i]) * sign;
      const dz = (pts[2 * j + 1] - pts[2 * i + 1]) * sign;
      return Math.atan2(dx, dz);
    };
    for (let i = 1; i < n - 1; i++) {
      const node = nodes[i];
      if (node < 0 || this.degree[node] < 3) continue;
      const dirIn = dirAt(i, -1);
      const turn = wrap(dirAt(i, 1) - dirIn); // + to the left
      const a = Math.abs(turn);
      // As a navigator decides: no instruction where the route is the straightest way on (the
      // road bends and the others leave it), only where it leaves the straightest way.
      const next = nodes[i + 1];
      let straighter = false;
      for (let k = this.start[node]; k < this.start[node + 1]; k++) {
        const to = this.to[k];
        if (to === next || to === nodes[i - 1]) continue;
        const other = Math.abs(wrap(Math.atan2(this.x[to] - this.x[node], this.z[to] - this.z[node]) - dirIn));
        if (other < a - 0.05) straighter = true;
      }
      if (!straighter && a < 1.05) continue;
      if (a < 0.3) continue;
      const side = turn > 0 ? 'left' : 'right';
      const kind = a < 0.95 ? `slight-${side}` : a < 2.2 ? side : a < 2.85 ? `sharp-${side}` : 'uturn';
      const out = this.roads[roads[i + 1]];
      steps.push({ i, at: cum[i], kind, street: out.name >= 0 ? this.names[out.name] : '', said: new Set() });
    }
    // two turns a few metres apart (a junction drawn as two points) are one turn
    for (let k = steps.length - 1; k > 0; k--) {
      if (steps[k].at - steps[k - 1].at < 14) steps.splice(k, 1);
    }
    steps.push({ i: n - 1, at: route.length, kind: 'arrive', street: '', said: new Set() });
    return steps;
  }
}

/** Where the car is along a route: distance along it and how far off it. */
export function progress(route, x, z, hint = 0) {
  const p = route.pts;
  const n = p.length / 2;
  let best = { along: route.cum[Math.min(hint, n - 1)], off: Infinity, index: hint };
  for (let i = Math.max(0, hint - 6); i < Math.min(n - 1, hint + 60); i++) {
    const ax = p[2 * i];
    const az = p[2 * i + 1];
    const dx = p[2 * i + 2] - ax;
    const dz = p[2 * i + 3] - az;
    const L2 = dx * dx + dz * dz || 1;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L2));
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
    if (d < best.off - 0.01) best = { along: route.cum[i] + t * Math.sqrt(L2), off: d, index: i };
  }
  return best;
}

export const OFF_ROUTE_M = OFF_ROUTE;

/** Distances as the satnav reads them out on screen. */
export function distanceText(m) {
  if (m >= 1000) return `${(m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ',')} km`;
  if (m >= 100) return `${Math.round(m / 50) * 50} m`;
  return `${Math.max(10, Math.round(m / 10) * 10)} m`;
}

/** The voice: one prompt at a time, the newest waiting one replacing an older one. */
export class NavVoice {
  /**
   * @param {import('../audio/engineAudio.js').EngineAudio} engine
   * @param {{clips: Record<string, string>, distances: number[]}} set
   * @param {(file: string) => string} url
   */
  constructor(engine, set, url) {
    this.engine = engine;
    this.set = set;
    this.url = url;
    this.buffers = new Map();
    this.loading = null;
    this.playing = null;
    this.next = null;
    this.enabled = true;
  }

  _load() {
    const c = this.engine.ctx;
    if (!c || this.loading) return this.loading;
    this.loading = Promise.all(
      Object.entries(this.set.clips).map(([id, file]) =>
        fetch(this.url(file))
          .then((r) => r.arrayBuffer())
          .then((b) => c.decodeAudioData(b))
          .then((buf) => this.buffers.set(id, buf))
          .catch(() => {}),
      ),
    );
    return this.loading;
  }

  /** The prompt for a turn at a distance (null: the turn is now). */
  say(id) {
    if (!this.enabled || !this.engine.ctx) return;
    this._load();
    if (this.playing) {
      this.next = id;
      return;
    }
    this._play(id);
  }

  sayTurn(kind, distance) {
    if (kind === 'arrive') return;
    if (distance === null) {
      this.say(`${kind}_now`);
      return;
    }
    const d = this.set.distances.reduce((a, b) => (Math.abs(b - distance) < Math.abs(a - distance) ? b : a));
    this.say(`${kind}_${d}`);
  }

  _play(id) {
    const c = this.engine.ctx;
    const buf = this.buffers.get(id);
    if (!buf) {
      // not down yet: try again when it is (a prompt late by a moment is better than none)
      this._load()?.then(() => {
        if (this.buffers.has(id) && !this.playing) this._play(id);
      });
      return;
    }
    if (this.engine.muted) return;
    const src = c.createBufferSource();
    src.buffer = buf;
    const g = c.createGain();
    g.gain.value = 1.1 * (this.engine.volume ?? 1);
    // past the cabin's muffling: the satnav speaks inside the car
    src.connect(g).connect(this.engine.limiter ?? this.engine.master);
    // the car's own sound steps back while the satnav speaks, as a car's audio system does it
    const master = this.engine.master?.gain;
    master?.setTargetAtTime((this.engine.volume ?? 1) * 0.55, c.currentTime, 0.06);
    src.onended = () => {
      this.playing = null;
      const n = this.next;
      this.next = null;
      if (n) this._play(n);
      else this.engine._applyMaster?.();
    };
    this.playing = src;
    src.start();
  }

  stop() {
    this.next = null;
    try {
      this.playing?.stop();
    } catch {
      /* already ended */
    }
    this.playing = null;
    this.engine._applyMaster?.();
  }
}
