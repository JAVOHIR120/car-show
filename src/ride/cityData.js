// Reads the city file made by tools/city/build-city.mjs (real Samarkand from OpenStreetMap).
// Everything in it is integer decimetres; here it becomes metres. Axes: +X east, +Z south.

import { fetchAsset } from '../assetUrl.js';

const M = 0.1;

/** A ring or a line: [n, x0, z0, dx, dz, ...] starting at `at`. Returns flat x,z pairs. */
function readRing(a, at) {
  const n = a[at];
  const out = new Float32Array(n * 2);
  let x = a[at + 1];
  let z = a[at + 2];
  out[0] = x * M;
  out[1] = z * M;
  for (let i = 1; i < n; i++) {
    x += a[at + 1 + i * 2];
    z += a[at + 2 + i * 2];
    out[i * 2] = x * M;
    out[i * 2 + 1] = z * M;
  }
  return { ring: out, next: at + 1 + n * 2 };
}

function readPoly(a, at) {
  const holesCount = a[at];
  const outer = readRing(a, at + 1);
  const holes = [];
  let next = outer.next;
  for (let h = 0; h < holesCount; h++) {
    const r = readRing(a, next);
    holes.push(r.ring);
    next = r.next;
  }
  return { outer: outer.ring, holes };
}

export const BUILDING = { house: 0, block: 1, civic: 2, historic: 3, shed: 4, church: 5 };
export const ROAD = { primary: 0, secondary: 1, tertiary: 2, residential: 3, service: 4, pedestrian: 5, footway: 6, steps: 7 };
export const AREA = { park: 0, wood: 1, water: 2, plaza: 3, parking: 4, pitch: 5, grave: 6, fountain: 7, lawn: 8, granite: 9, paved: 10 };
export const SHAPE = { box: 0, drum: 1, minaret: 2 };

export async function loadCity(url) {
  const res = await fetchAsset(url);
  const raw = await res.json();
  const [minX, minZ, maxX, maxZ] = raw.bounds.map((v) => v * M);
  return {
    attribution: raw.attribution,
    bounds: { minX, minZ, maxX, maxZ },
    names: raw.names,
    spawn: { x: raw.spawn.x * M, z: raw.spawn.z * M, heading: raw.spawn.heading, street: raw.spawn.street },
    buildings: raw.buildings.map((b) => ({ kind: b[0], h: b[1] * M, seed: b[2], hasParts: (b[3] & 1) === 1, neo: (b[3] & 2) === 2, hip: (b[3] & 4) === 4, ...readPoly(b, 4) })),
    parts: raw.parts.map((p) => ({ kind: p[0], shape: p[1], h: p[2] * M, minH: p[3] * M, portal: p[4], ...readPoly(p, 5) })),
    domes: raw.domes.map((d) => ({ x: d[0] * M, z: d[1] * M, r: d[2] * M, base: d[3] * M, top: d[4] * M, ribbed: d[5] === 1 })),
    roads: raw.roads.map((r) => ({ kind: r[0], width: r[1] * M, name: r[2], oneway: r[3] === 1, pts: readRing(r, 4).ring })),
    areas: raw.areas.map((a) => ({ kind: a[0], ring: readRing(a, 1).ring })),
    walls: raw.walls.map((w) => ({ kind: w[0], h: w[1] * M, pts: readRing(w, 2).ring })),
    streams: raw.streams.map((s) => ({ width: s[0] * M, pts: readRing(s, 1).ring })),
    trees: Float32Array.from(raw.trees, (v, i) => (i % 3 === 2 ? v : v * M)),
    lamps: Float32Array.from(raw.lamps, (v, i) => (i % 3 === 2 ? (v * Math.PI) / 1800 : v * M)),
    crossings: Float32Array.from(raw.crossings, (v, i) => (i % 4 === 2 ? (v * Math.PI) / 1800 : v * M)),
    sights: raw.sights.map((s) => ({ name: s[0], x: s[1] * M, z: s[2] * M, rank: s[3] })),
    // the statue's square: its fountain channel, flowerbeds and podium (angles in decidegrees)
    channels: (raw.channels ?? []).map((c) => ({ cx: c[0] * M, cz: c[1] * M, r0: c[2] * M, r1: c[3] * M, a0: (c[4] * Math.PI) / 1800, a1: (c[5] * Math.PI) / 1800 })),
    beds: (raw.beds ?? []).map((b) => ({ cx: b[0] * M, cz: b[1] * M, a0: (b[2] * Math.PI) / 1800, a1: (b[3] * Math.PI) / 1800, rs: b[4] * M, re: b[5] * M, w: b[6] * M })),
    podiums: (raw.podiums ?? []).map((p) => ({ x: p[0] * M, z: p[1] * M, w: p[2] * M, d: p[3] * M, h: p[4] * M, angle: (p[5] * Math.PI) / 1800, stone: p[6] ?? 0 })),
  };
}

/** Seeded 0..1 from an integer: the same city for everyone. */
export function rnd(seed, salt = 0) {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
