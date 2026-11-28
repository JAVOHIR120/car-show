// Samarkand as a scene. The layout is the real one (OpenStreetMap: every building outline,
// every street, the parks and the water of the whole city); this file gives it surfaces, light
// and trees, and builds it square by square around the car: ninety thousand buildings are on
// the map, a few thousand are in sight.
//
// Ground is drawn in flat layers, one over the other, all in the plane y = 0: bare ground,
// green, water, squares, pavements, kerbs, asphalt, paint. Only the bare ground writes depth;
// the layers above it are ordered by renderOrder and pulled forward by polygon offset, and they
// all take their texture from world x,z, so where two strips of the same kind overlap (every
// junction) the overlap cannot be seen.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  EquirectangularReflectionMapping,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PMREMGenerator,
  Quaternion,
  Sphere,
  Vector2,
  Vector3,
} from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl, withRetry } from '../assetUrl.js';
import { clampHalfFloatPeaks } from '../scene/environment.js';
import { makeTextures } from './textures.js';
import { loadSurfaces, disposeSurfaces } from './materials.js';
import { buildLandmarks } from './landmarks.js';
import { makeTreeKit } from './trees.js';
import { CityIndex } from './collision.js';
import { Batch, polygon, ribbon, dashes, disc, walls, offsets, ringCentre, ringArea, triFacing } from './geom.js';
import { BUILDING, ROAD, AREA, rnd } from './cityData.js';

const CELL = 400; // metres: the city is built and dropped in squares of this size
// Inside a square, the sun's shadow casters and the detail of the trees are chosen in smaller
// squares, so that only what is near the car is drawn into the shadow map or drawn in full.
const SUB = 100;
const SUBS = CELL / SUB;
// A square is built a little at a time: at most this many milliseconds of each frame.
const SLICE_MS = 3;
// What each camera sees: the picture sees layer 1 (the city) and 0 (the car, the scans); the
// sun's shadow camera sees layer 2 (the near squares' casters) and 0.
export const VIEW_LAYER = 1;
export const SHADOW_LAYER = 2;
const tick = () => new Promise((r) => setTimeout(r, 0));
const colors = (list) => list.map((h) => new Color(h));

// The sun of the photographed sky (tools/city/hdr-sun.mjs): 48 degrees up, from the south-east.
export const SUN_DIR = new Vector3(0.553, 0.743, 0.3769).normalize();
const HORIZON = new Color().setRGB(0.52, 0.56, 0.67); // the sky's own horizon, for the haze

const WALL = {
  house: colors(['#f2ede2', '#e9dcc3', '#e6cfae', '#efe3d3', '#d9d4c9', '#e8d2c0', '#dcc9a8', '#f4f0e8']),
  block: colors(['#d6d0c4', '#cfc6b3', '#e0d7c6', '#c9c4bb', '#d9c7a7']),
  civic: colors(['#e7e0d0', '#ddd5c4', '#efe9dc', '#d8cdb8']),
  shed: colors(['#bdb7ab', '#a9a398']),
  church: colors(['#f3f1ea']),
};
const WALL_KEYS = ['house', 'block', 'civic', 'historic', 'shed', 'church'];
const ROOF_FLAT = colors(['#6b6a66', '#77746d', '#5f5e5b', '#857f73']);
const GARDEN_WALL = new Color('#d6cab3');
const CITY_WALL = new Color('#b89a6c');
const WHITE = new Color('#ffffff');
// real asphalt, a shade apart by the class of road (fresh on the main streets, bleached in the lanes)
const ASPHALT_TINT = [new Color(0.23, 0.235, 0.26), new Color(0.24, 0.245, 0.27), new Color(0.25, 0.255, 0.28), new Color(0.36, 0.365, 0.38), new Color(0.46, 0.455, 0.44)];
const GREEN = { [AREA.park]: new Color('#b6e08a'), [AREA.wood]: new Color('#b9c79a'), [AREA.pitch]: new Color('#d8f0b0'), [AREA.grave]: new Color('#e6e0c0') };
const PAINT = new Color('#ecebe4');
// courtyard walls: whitewash, cream, clay, bare render; and the painted steel of their gates
const YARD_WALL = colors(['#efe9dc', '#e4d8c0', '#d9c8a8', '#c9b796', '#e8e2d6', '#cfc9be', '#dfd0b2', '#f3efe6']);
const GATE = colors(['#4b6a8f', '#3f7078', '#5a7a5e', '#6e5442', '#7a4a40', '#b9bcbf', '#5f676d', '#465f7d']);
const CANOPY = new Color('#8a8479');
// brick-faced buildings keep the brick's own colour, a shade apart
const BRICK_TINT = colors(['#ffffff', '#f6efe4', '#efe6d8', '#fbf4ea', '#e9dfd0']);
// painted profiled steel: the roofs of Samarkand (green, blue, red-brown, plain galvanised)
const ROOF_METAL = colors(['#5d8a64', '#4f7f5c', '#4f7097', '#5b7ea3', '#8e5442', '#7d4a3a', '#c3c6c9', '#a9adb1', '#4f8585']);
// the yellow gas pipe that runs along every street wall and arches over every gate
const GAS = new Color('#e3b51f');
const BALCONY = colors(['#ece9e2', '#d8dfe7', '#d3dccf', '#e8dfcf', '#cbd5df', '#f2f0ea', '#e3d2bd']);
const BALCONY_GLASS = new Color('#3b4a55');
const VERGE = new Color('#b4d488'); // the watered grass of the street verges
// the painted street fence: ochre panels, white pilasters and coping, a dark red plinth
const FENCE_BODY = colors(['#e8cf86', '#e4c97e', '#ecd593', '#dfc67f']);
const FENCE_WHITE = new Color('#f3f1ea');
const FENCE_PLINTH = new Color('#7c3428');
// the university's white stone and its grey roof
const NEO_WHITE = new Color('#f3efe5');
const NEO_ROOF = new Color('#7d858c');
const NEO_BRONZE = new Color('#a8854f');
const FENCE_BLACK = new Color('#1d1e1f');
const BENCH_WOOD = new Color('#7a5236');
const LANTERN_GLASS = new Color('#f4ead0');
// the statue's square and the institute across from it: the channel's dark granite rim and white
// marble wall, the podium's red-brown granite, the watered lawn, the steps, the maroon railings,
// the cream of the walls and the terracotta of the ground floor
const GRANITE_DARK = new Color('#4c4846');
// marble and the jets' white take more than full white: they stay white in shade and under AgX
const MARBLE = new Color(1.45, 1.45, 1.4);
const PODIUM = new Color('#8c5c4c');
const LAWN = new Color('#62c24c');
const STEP = new Color('#d8d2c6');
const RAIL = new Color('#6e2f2a');
const NEO_CREAM = new Color('#ead39a');
const TERRACOTTA = new Color('#d48c5c');
const SIGN_BROWN = new Color('#7a3e26');

/** The four corners of a podium (x, z, width, depth, angle) as a flat ring. */
function podiumRing(p) {
  const c = Math.cos(p.angle);
  const s = Math.sin(p.angle);
  const out = new Float32Array(8);
  [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => {
    const u = (a * p.w) / 2;
    const v = (b * p.d) / 2;
    out[i * 2] = p.x + u * c - v * s;
    out[i * 2 + 1] = p.z + u * s + v * c;
  });
  return out;
}

/**
 * An upright slab from a to b (a wall, a gate, a canopy): both faces and the top, and the
 * underside when it hangs in the air. `uv` = [u0, u1, v0, v1] for a picture that fills the faces;
 * otherwise the texture runs on in metres.
 */
function slab(batch, ax, az, bx, bz, y0, y1, thick, col, { tile = 3, uv = null, under = false } = {}) {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 0.02) return;
  const nx = dz / len;
  const nz = -dx / len;
  const hx = (nx * thick) / 2;
  const hz = (nz * thick) / 2;
  const [u0, u1, v0, v1] = uv ?? [0, len / tile, y0 / tile, y1 / tile];
  for (const s of [1, -1]) {
    const base = batch.vertexCount;
    batch.v(ax + hx * s, y0, az + hz * s, nx * s, 0, nz * s, u0, v0, col);
    batch.v(bx + hx * s, y0, bz + hz * s, nx * s, 0, nz * s, u1, v0, col);
    batch.v(bx + hx * s, y1, bz + hz * s, nx * s, 0, nz * s, u1, v1, col);
    batch.v(ax + hx * s, y1, az + hz * s, nx * s, 0, nz * s, u0, v1, col);
    triFacing(batch, base, base + 1, base + 2, nx * s, 0, nz * s);
    triFacing(batch, base, base + 2, base + 3, nx * s, 0, nz * s);
  }
  // the two ends
  for (const [ex, ez, s] of [[ax, az, -1], [bx, bz, 1]]) {
    const base = batch.vertexCount;
    const ox = (dx / len) * s;
    const oz = (dz / len) * s;
    batch.v(ex + hx, y0, ez + hz, ox, 0, oz, 0, v0, col);
    batch.v(ex - hx, y0, ez - hz, ox, 0, oz, thick / tile, v0, col);
    batch.v(ex - hx, y1, ez - hz, ox, 0, oz, thick / tile, v1, col);
    batch.v(ex + hx, y1, ez + hz, ox, 0, oz, 0, v1, col);
    triFacing(batch, base, base + 1, base + 2, ox, 0, oz);
    triFacing(batch, base, base + 2, base + 3, ox, 0, oz);
  }
  for (const [y, ny] of under ? [[y1, 1], [y0, -1]] : [[y1, 1]]) {
    const base = batch.vertexCount;
    batch.v(ax + hx, y, az + hz, 0, ny, 0, 0, 0, col);
    batch.v(bx + hx, y, bz + hz, 0, ny, 0, len / tile, 0, col);
    batch.v(bx - hx, y, bz - hz, 0, ny, 0, len / tile, thick / tile, col);
    batch.v(ax - hx, y, az - hz, 0, ny, 0, 0, thick / tile, col);
    triFacing(batch, base, base + 1, base + 2, 0, ny, 0);
    triFacing(batch, base, base + 2, base + 3, 0, ny, 0);
  }
}

/**
 * Shade a flat layer by where it lies in the world: `body` runs after the map is applied, with
 * vGround (world x, z) and gNoise (value noise) at hand.
 */
function worldShader(mat, key, body, uniforms = {}, decl = '') {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGround;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvGround = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${decl}
varying vec2 vGround;
float gHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float gNoise( vec2 p ) {
  vec2 i = floor( p ); vec2 f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( gHash( i ), gHash( i + vec2( 1.0, 0.0 ) ), f.x ), mix( gHash( i + vec2( 0.0, 1.0 ) ), gHash( i + vec2( 1.0, 1.0 ) ), f.x ), f.y );
}`,
      )
      .replace('#include <map_fragment>', `#include <map_fragment>\n${body}`);
  };
  mat.customProgramCacheKey = () => key;
}

/** A round column from y0 to y1 with a square base and capital. */
function column(batch, x, z, y0, y1, r, col) {
  const sides = 14;
  const base = batch.vertexCount;
  for (let k = 0; k <= sides; k++) {
    const a = (k / sides) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    batch.v(x + c * r, y0 + 0.5, z + s * r, c, 0, s, 0, 0, col);
    batch.v(x + c * r * 0.88, y1 - 0.5, z + s * r * 0.88, c, 0, s, 0, 0, col);
  }
  for (let k = 0; k < sides; k++) {
    const i = base + k * 2;
    triFacing(batch, i, i + 2, i + 3, Math.cos(((k + 0.5) / sides) * Math.PI * 2), 0, Math.sin(((k + 0.5) / sides) * Math.PI * 2));
    triFacing(batch, i, i + 3, i + 1, Math.cos(((k + 0.5) / sides) * Math.PI * 2), 0, Math.sin(((k + 0.5) / sides) * Math.PI * 2));
  }
  const q = r * 1.3;
  slab(batch, x - q, z, x + q, z, y0, y0 + 0.5, q * 2, col); // base
  slab(batch, x - q, z, x + q, z, y1 - 0.5, y1, q * 2, col, { under: true }); // capital
}

/** A square bar between two points (a pipe, a bracket): four sides, half width r. */
function beam(batch, a, b, r, col) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const dz = b[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-3) return;
  const d = [dx / len, dy / len, dz / len];
  const h = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [d[1] * h[2] - d[2] * h[1], d[2] * h[0] - d[0] * h[2], d[0] * h[1] - d[1] * h[0]];
  const ul = Math.hypot(...u);
  u = u.map((q) => q / ul);
  const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
  const sides = [u, v, u.map((q) => -q), v.map((q) => -q)];
  for (let k = 0; k < 4; k++) {
    const n = sides[k];
    const m = sides[(k + 1) % 4];
    const base = batch.vertexCount;
    for (const [p, s, t] of [[a, 1, 1], [b, 1, 1], [b, 1, -1], [a, 1, -1]]) {
      // the face between two corners of the square section, facing out along n
      const off = [0, 1, 2].map((i) => (n[i] + m[i] * t) * r * s);
      batch.v(p[0] + off[0], p[1] + off[1], p[2] + off[2], n[0], n[1], n[2], 0, 0, col);
    }
    triFacing(batch, base, base + 1, base + 2, n[0], n[1], n[2]);
    triFacing(batch, base, base + 2, base + 3, n[0], n[1], n[2]);
  }
}

/**
 * Balconies of a block of flats: on every storey above the ground floor, on about a third of
 * the bays, a slab with a parapet; half of them glazed in, as most are.
 */
function balconies(batch, glass, ring, top, storey, bay, seed) {
  const n = ring.length / 2;
  const sign = ringArea(ring) > 0 ? 1 : -1;
  const storeys = Math.max(1, Math.round(top / storey));
  if (storeys < 3) return;
  const sh = top / storeys;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[i * 2];
    const az = ring[i * 2 + 1];
    const len = Math.hypot(ring[j * 2] - ax, ring[j * 2 + 1] - az);
    const bays = Math.round(len / bay);
    if (bays < 3) continue;
    const ux = (ring[j * 2] - ax) / len;
    const uz = (ring[j * 2 + 1] - az) / len;
    const nx = uz * sign;
    const nz = -ux * sign;
    const bw = len / bays;
    const col = BALCONY[Math.floor(rnd(seed, i + 40) * BALCONY.length)];
    for (let s = 1; s < storeys; s++) {
      for (let k = 0; k < bays; k++) {
        const r = rnd(seed, i * 977 + s * 31 + k);
        if (r > 0.33) continue;
        const glazed = rnd(seed, i * 977 + s * 31 + k + 5000) < 0.55;
        const c0 = (k + 0.11) * bw;
        const c1 = (k + 0.89) * bw;
        const depth = 1.05;
        const y = s * sh;
        const P = (t, out) => [ax + ux * t + nx * out, az + uz * t + nz * out];
        const [f0x, f0z] = P(c0, depth);
        const [f1x, f1z] = P(c1, depth);
        const [w0x, w0z] = P(c0, 0.02);
        const [w1x, w1z] = P(c1, 0.02);
        const [m0x, m0z] = P(c0, depth / 2);
        const [m1x, m1z] = P(c1, depth / 2);
        slab(batch, m0x, m0z, m1x, m1z, y - 0.14, y, depth, col, { under: true }); // the floor slab
        slab(batch, f0x, f0z, f1x, f1z, y, y + 1.05, 0.08, col); // the parapet
        slab(batch, w0x, w0z, f0x, f0z, y, y + 1.05, 0.08, col);
        slab(batch, w1x, w1z, f1x, f1z, y, y + 1.05, 0.08, col);
        if (glazed && s < storeys) {
          const g = Math.min(sh - 1.2, 1.5);
          slab(glass, f0x, f0z, f1x, f1z, y + 1.05, y + 1.05 + g, 0.05, BALCONY_GLASS);
          slab(glass, w0x, w0z, f0x, f0z, y + 1.05, y + 1.05 + g, 0.05, BALCONY_GLASS);
          slab(glass, w1x, w1z, f1x, f1z, y + 1.05, y + 1.05 + g, 0.05, BALCONY_GLASS);
          slab(batch, m0x, m0z, m1x, m1z, y + 1.05 + g, y + 1.17 + g, depth, col, { under: true });
        }
      }
    }
  }
}

/**
 * The walls of an ordinary building, from its facade sheet (textures.js): four bays across,
 * the bottom row the ground floor, the three rows above it the upper storeys.
 */
function facadeWalls(batch, ring, top, { bay, storey, col, seed, solidInside = true }) {
  const n = ring.length / 2;
  const sign = ringArea(ring) > 0 === solidInside ? 1 : -1;
  const storeys = Math.max(1, Math.round(top / storey));
  const sh = top / storeys;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[i * 2];
    const az = ring[i * 2 + 1];
    const bx = ring[j * 2];
    const bz = ring[j * 2 + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.05) continue;
    const nx = ((bz - az) / len) * sign;
    const nz = (-(bx - ax) / len) * sign;
    const bays = Math.round(len / bay);
    // a wall too short for a window takes the bare strip at the edge of the sheet
    const u0 = bays >= 1 ? Math.floor(rnd(seed, i + 20) * 4) / 4 : 0.006;
    const u1 = bays >= 1 ? u0 + bays / 4 : 0.014;
    for (let s = 0; s < storeys; ) {
      const rows = s === 0 ? 1 : Math.min(3, storeys - s);
      const v0 = s === 0 ? 0 : 0.25;
      const y0 = s * sh;
      const y1 = (s + rows) * sh;
      const base = batch.vertexCount;
      batch.v(ax, y0, az, nx, 0, nz, u0, v0, col);
      batch.v(bx, y0, bz, nx, 0, nz, u1, v0, col);
      batch.v(bx, y1, bz, nx, 0, nz, u1, v0 + rows / 4, col);
      batch.v(ax, y1, az, nx, 0, nz, u0, v0 + rows / 4, col);
      if (sign > 0) batch.quad(base, base + 3, base + 2, base + 1);
      else batch.quad(base, base + 1, base + 2, base + 3);
      s += rows;
    }
  }
}

/** A flat facet of a roof (3 or 4 corners), lit as one plane, facing up. */
function facet(batch, pts, col, tile = 0) {
  const [a, b, c] = pts;
  let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]);
  let ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
  let nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-6) return;
  nx /= l;
  ny /= l;
  nz /= l;
  if (ny < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  const base = batch.vertexCount;
  // texture: u along the first edge (the eaves), v up the slope, so sheeting runs down the roof
  let ux = b[0] - a[0];
  let uy = b[1] - a[1];
  let uz = b[2] - a[2];
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const vx = ny * uz - nz * uy;
  const vy = nz * ux - nx * uz;
  const vz = nx * uy - ny * ux;
  for (const p of pts) {
    const dx = p[0] - a[0];
    const dy = p[1] - a[1];
    const dz = p[2] - a[2];
    batch.v(p[0], p[1], p[2], nx, ny, nz, tile ? (dx * ux + dy * uy + dz * uz) / tile : 0, tile ? (dx * vx + dy * vy + dz * vz) / tile : 0, col);
  }
  triFacing(batch, base, base + 1, base + 2, nx, ny, nz);
  if (pts.length === 4) triFacing(batch, base, base + 2, base + 3, nx, ny, nz);
}

/** Hipped roof over a four-cornered house: a ridge along the long side, eaves a hand past the wall. */
function hipRoof(batch, ring, eaves, rise, col) {
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < 4; i++) {
    cx += ring[i * 2] / 4;
    cz += ring[i * 2 + 1] / 4;
  }
  // corners pushed out from the middle: the roof overhangs the walls
  const P = [0, 1, 2, 3].map((i) => {
    const dx = ring[i * 2] - cx;
    const dz = ring[i * 2 + 1] - cz;
    const l = Math.hypot(dx, dz) || 1;
    return [ring[i * 2] + (dx / l) * 0.45, ring[i * 2 + 1] + (dz / l) * 0.45];
  });
  const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const k = d(P[0], P[1]) >= d(P[1], P[2]) ? 0 : 1;
  const [A, B, C, D] = [P[k], P[(k + 1) % 4], P[(k + 2) % 4], P[(k + 3) % 4]];
  const mAD = [(A[0] + D[0]) / 2, (A[1] + D[1]) / 2];
  const mBC = [(B[0] + C[0]) / 2, (B[1] + C[1]) / 2];
  const axis = d(mAD, mBC);
  const short = (d(B, C) + d(A, D)) / 2;
  const inset = Math.min(axis * 0.5 - 0.01, short * 0.5);
  const ux = (mBC[0] - mAD[0]) / axis;
  const uz = (mBC[1] - mAD[1]) / axis;
  const top = eaves + rise;
  const R1 = [mAD[0] + ux * inset, top, mAD[1] + uz * inset];
  const R2 = [mBC[0] - ux * inset, top, mBC[1] - uz * inset];
  const g = (p) => [p[0], eaves - 0.12, p[1]];
  facet(batch, [g(A), g(B), R2, R1], col, 2.2);
  facet(batch, [g(C), g(D), R1, R2], col, 2.2);
  facet(batch, [g(D), g(A), R1], col, 2.2);
  facet(batch, [g(B), g(C), R2], col, 2.2);
}

/** A street lamp, its arm reaching along +Z (towards the road once placed). */
function lampGeometry() {
  const tint = (g, rgb) => {
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set(rgb, i * 3);
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
    g.deleteAttribute('uv');
    return g;
  };
  const steel = [0.42, 0.43, 0.44];
  const base = tint(new CylinderGeometry(0.16, 0.18, 0.5, 10).toNonIndexed(), [0.3, 0.3, 0.3]);
  base.translate(0, 0.25, 0);
  const pole = tint(new CylinderGeometry(0.065, 0.12, 10.5, 10).toNonIndexed(), steel);
  pole.translate(0, 5.25, 0);
  // the arm rises a little as it reaches out over the road
  const arm = tint(new BoxGeometry(0.07, 0.07, 2.3).toNonIndexed(), steel);
  arm.rotateX(-0.2);
  arm.translate(0, 10.45, 1.12);
  const head = tint(new BoxGeometry(0.32, 0.1, 0.78).toNonIndexed(), [0.5, 0.51, 0.52]);
  head.rotateX(-0.12);
  head.translate(0, 10.68, 2.3);
  const g = mergeGeometries([base, pole, arm, head]);
  for (const part of [base, pole, arm, head]) part.dispose();
  return g;
}

/** The photographed sky: the picture behind everything, and (sun taken out) the light. */
async function loadSky(renderer, quality) {
  const url = assetUrl(`hdri/kloofendal_48d_partly_cloudy_puresky_${quality === 'high' ? '2k' : '1k'}.hdr`);
  const hdr = await withRetry(() => new HDRLoader().loadAsync(url));
  hdr.mapping = EquirectangularReflectionMapping;
  // The sun is a lamp with shadows; left in the sky as well it would light everything twice.
  const soft = new DataTexture(hdr.image.data.slice(), hdr.image.width, hdr.image.height, hdr.format, hdr.type);
  soft.mapping = EquirectangularReflectionMapping;
  soft.colorSpace = hdr.colorSpace;
  soft.minFilter = hdr.minFilter;
  soft.magFilter = hdr.magFilter;
  soft.flipY = hdr.flipY;
  soft.generateMipmaps = false;
  soft.needsUpdate = true;
  clampHalfFloatPeaks(soft, 9);
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromEquirectangular(soft);
  soft.dispose();
  pmrem.dispose();
  return { background: hdr, environment: env.texture, dispose: () => (hdr.dispose(), env.dispose()) };
}

/**
 * @param {object} o
 * @param {import('three').WebGLRenderer} o.renderer
 * @param {object} o.data the city (cityData.js)
 * @param {'low'|'high'} o.quality
 * @param {(fraction:number)=>void} [o.onProgress]
 * @param {ReturnType<import('./scans.js').regionOf>[]} [o.regions] the blocks that real scans
 *        fill: nothing of the drawn city is built inside them, and the car stays outside
 * @param {{x:number, z:number}} [o.start] where the ride begins: that part is built before it returns
 */
export async function buildCity({ renderer, data, quality, weak = false, onProgress, regions = [], start = { x: 0, z: 0 } }) {
  const high = quality === 'high';
  // how far the city stands built around the eye, and where it is let go again (a laptop's
  // built-in graphics gets a shorter reach: the haze closes in sooner)
  const BUILD = high && !weak ? 1300 : high ? 1000 : 760;
  // trees in full within NEAR metres of the eye, in part to MID, as a few cards beyond
  const NEAR = weak || !high ? 45 : 60;
  const MID = weak || !high ? 160 : 210;
  // the sun's shadow covers this far round the point the picture is about
  const SHADOW_R = weak || !high ? 140 : 200;
  const DROP = BUILD + CELL * 0.8;
  const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), high ? 16 : 4);
  const [S, kit] = await Promise.all([loadSurfaces(anisotropy), makeTreeKit(anisotropy)]);
  const T = makeTextures(anisotropy, S.wall.map.image, high ? 1024 : 512, S.brick.map.image, S.brick.normalMap.image, S.wall.normalMap.image);
  const group = new Group();
  group.name = 'samarkand';
  const disposables = [kit];
  const own = (x) => (disposables.push(x), x);
  const index = new CityIndex(data.bounds);
  const stats = { cells: 0, built: 0 };
  const b = data.bounds;
  const inScan = (x, z) => {
    for (const r of regions) if (r.has(x, z)) return true;
    return false;
  };
  const ringInScan = (ring) => {
    if (!regions.length) return false;
    const [x, z] = ringCentre(ring);
    return inScan(x, z);
  };
  const addStatic = (mesh) => {
    if (!mesh) return null;
    mesh.updateMatrix();
    group.add(mesh);
    own(mesh.geometry);
    return mesh;
  };

  const skyJob = loadSky(renderer, quality);

  // --- materials, shared by every square ---------------------------------------------------------
  const layer = (order, params) =>
    own(new MeshStandardMaterial({ roughness: 0.93, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -order, polygonOffsetUnits: -order * 2, ...params }));
  const LAYERS = {
    green: { mat: layer(1, { ...S.grass, vertexColors: true, roughness: 0.97 }), order: 1, colors: true },
    water: { mat: layer(2, { color: '#3c6c78', roughness: 0.07 }), order: 2 },
    pool: { mat: layer(2, { color: '#414d49', roughness: 0.16 }), order: 2 },
    flowers: { mat: layer(2, { map: T.flowers, roughness: 0.85 }), order: 2 },
    beds: { mat: layer(2, { map: T.beds, roughness: 0.85 }), order: 2 },
    plaza: { mat: layer(3, { ...S.plaza, roughness: 0.86 }), order: 3 },
    granite: { mat: layer(3, { ...S.pavers, color: '#ffd2bd', roughness: 0.55 }), order: 3 },
    paving: { mat: layer(4, { ...S.pavers, roughness: 0.9 }), order: 4 },
    verge: { mat: layer(5, { ...S.grass, vertexColors: true, roughness: 0.97 }), order: 5, colors: true },
    aryk: { mat: layer(6, { color: '#2c2a25', roughness: 0.6 }), order: 6 },
    kerb: { mat: layer(7, { color: '#b9b5ab', roughness: 0.82 }), order: 7 },
    lane: { mat: layer(8, { ...S.lane, vertexColors: true, roughness: 0.95 }), order: 8, colors: true },
    asphalt: { mat: layer(9, { ...S.asphalt, vertexColors: true, roughness: 0.9 }), order: 9, colors: true },
    paint: { mat: layer(10, { vertexColors: true, roughness: 0.62 }), order: 10, colors: true },
  };
  // the facade sheets mark their glass as polished metal: it mirrors the sky
  // Road paint fades into the asphalt with distance: a line a few centimetres wide is less than
  // a pixel far off, and it flickered in and out as the car moved.
  LAYERS.paint.mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.1 ), 0.85 * smoothstep( 30.0, 130.0, length( vViewPosition ) ) );',
    );
  };
  LAYERS.paint.mat.customProgramCacheKey = () => 'road-paint';
  // asphalt is never one even grey: repairs, wear, oil, laid by a noise in world space
  for (const [name, key] of [['asphalt', 'asphalt-wear'], ['lane', 'lane-wear']]) {
    worldShader(LAYERS[name].mat, key, 'float aN = gNoise( vGround * 0.045 ) * 0.6 + gNoise( vGround * 0.19 ) * 0.4;\ndiffuseColor.rgb *= 0.62 + 0.62 * aN;');
  }
  // the kerb's light strip likewise, into the grey between asphalt and pavement
  LAYERS.kerb.mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '#include <color_fragment>\n\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.16 ), 0.7 * smoothstep( 40.0, 160.0, length( vViewPosition ) ) );',
    );
  };
  LAYERS.kerb.mat.customProgramCacheKey = () => 'road-kerb';
  const wallMat = (t) => own(new MeshStandardMaterial({ map: t.map, roughnessMap: t.rough, metalnessMap: t.rough, normalMap: t.normal, normalScale: new Vector2(0.9, 0.9), roughness: 1, metalness: 1, vertexColors: true }));
  const SOLIDS = {
    house: wallMat(T.house),
    block: wallMat(T.block),
    houseBrick: wallMat(T.houseBrick),
    neo: wallMat(T.neo),
    blockBrick: wallMat(T.blockBrick),
    roof: own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.74 })),
    hip: own(new MeshStandardMaterial({ ...S.roof, vertexColors: true, roughness: 0.52 })),
    yard: own(new MeshStandardMaterial({ map: T.plaster, normalMap: S.wall.normalMap, vertexColors: true, roughness: 0.95 })),
    yardBrick: own(new MeshStandardMaterial({ ...S.brick, vertexColors: true, roughness: 0.92 })),
    jets: own(new MeshBasicMaterial({ color: new Color(2.3, 2.4, 2.5), alphaMap: T.jet, transparent: true, depthWrite: false, side: DoubleSide })),
    sign: own(new MeshStandardMaterial({ map: T.sign, alphaTest: 0.45, roughness: 0.42, metalness: 0.55 })),
    kerbStone: own(new MeshStandardMaterial({ map: T.kerbStripe, roughness: 0.78 })),
    gate: own(new MeshStandardMaterial({ map: T.gate, vertexColors: true, roughness: 0.5, metalness: 0.35 })),
  };
  const lampGeo = own(lampGeometry());
  const lampMat = own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.6 }));

  // --- bare ground: one sheet far past the map, with a hole where each scan brings its own ----------
  {
    const m = 9000;
    const sheet = new Batch();
    polygon(
      sheet,
      new Float32Array([b.minX - m, b.minZ - m, b.maxX + m, b.minZ - m, b.maxX + m, b.maxZ + m, b.minX - m, b.maxZ + m]),
      regions.map((r) => r.ring),
      0,
      6,
    );
    const earth = own(new MeshStandardMaterial({ ...S.ground, roughness: 0.97, color: '#e2dccf' }));
    // bare earth broken by patches of dry grass, laid by a noise in world space (one sand colour
    // everywhere read as a desert)
    worldShader(
      earth,
      'earth',
      `float gN = gNoise( vGround * 0.031 ) * 0.55 + gNoise( vGround * 0.093 ) * 0.3 + gNoise( vGround * 0.41 ) * 0.15;
float gW = smoothstep( 0.44, 0.62, gN );
vec3 gC = texture2D( grassMap, vGround / 6.0 ).rgb * vec3( 0.95, 0.92, 0.6 );
diffuseColor.rgb = mix( diffuseColor.rgb, gC, gW * 0.88 );`,
      { grassMap: { value: S.grass.map } },
      'uniform sampler2D grassMap;',
    );
    addStatic(sheet.mesh(earth, { name: 'ground' }));
    // The rim of a scan. Under the scan lies a floor of dark earth (a drone sees no ground under
    // a tree, so the scan has gaps there), and round it runs a low stone kerb from that floor
    // up to just above the city's ground.
    if (regions.length) {
      const kerb = new Batch();
      const floor = new Batch();
      const DEPTH = -1.3;
      for (const r of regions) {
        const n = r.ring.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const ax = r.ring[i * 2];
          const az = r.ring[i * 2 + 1];
          const bx = r.ring[j * 2];
          const bz = r.ring[j * 2 + 1];
          // a kerb, never a wall: where a hedge or a tree stands on the rim it stays low
          const ta = Math.min(0.32, Math.max(0, r.heights[i])) + 0.1;
          const tb = Math.min(0.32, Math.max(0, r.heights[j])) + 0.1;
          // both windings, lit from above: it reads the same from the street and from inside
          for (const flip of [false, true]) {
            const base = kerb.vertexCount;
            kerb.v(ax, DEPTH, az, 0, 1, 0, 0, 0);
            kerb.v(bx, DEPTH, bz, 0, 1, 0, 1, 0);
            kerb.v(bx, tb, bz, 0, 1, 0, 1, 1);
            kerb.v(ax, ta, az, 0, 1, 0, 0, 1);
            if (flip) kerb.quad(base, base + 3, base + 2, base + 1);
            else kerb.quad(base, base + 1, base + 2, base + 3);
          }
        }
        polygon(floor, r.ring, [], DEPTH, 12);
        index.addFence(r.ring);
      }
      addStatic(kerb.mesh(own(new MeshStandardMaterial({ color: '#b3aa9a', roughness: 0.9 })), { cast: false, name: 'scan:kerb' }));
      addStatic(floor.mesh(own(new MeshStandardMaterial({ color: '#2f3323', roughness: 1 })), { cast: false, name: 'scan:floor' }));
    }
  }
  onProgress?.(0.1);
  await tick();

  // --- the register: what stands in which square (nothing is built yet) ------------------------------
  const cells = new Map();
  const cellAt = (x, z) => {
    const ix = Math.floor((x - b.minX) / CELL);
    const iz = Math.floor((z - b.minZ) / CELL);
    const key = ix + iz * 4096;
    let c = cells.get(key);
    if (!c) {
      c = {
        cx: b.minX + (ix + 0.5) * CELL,
        cz: b.minZ + (iz + 0.5) * CELL,
        buildings: [],
        areas: [],
        streams: [],
        roads: [],
        nodes: [],
        crossings: [],
        walls: [],
        trees: [],
        lamps: [],
        channels: [],
        beds: [],
        podiums: [],
        built: null,
      };
      cells.set(key, c);
    }
    return c;
  };
  // every outline and trunk stops the car from the start, built or not
  for (const bd of data.buildings) {
    const [cx, cz] = ringCentre(bd.outer);
    if (inScan(cx, cz)) continue; // the scan has the real one, and the car cannot get there
    index.addRing(bd.outer);
    for (const h of bd.holes) index.addRing(h);
    if (bd.hasParts || bd.kind === BUILDING.historic) continue; // drawn with the monuments
    cellAt(cx, cz).buildings.push(bd);
  }
  for (const p of data.parts) if (!ringInScan(p.outer)) index.addRing(p.outer);
  for (const a of data.areas) {
    if (a.ring.length < 6 || ringInScan(a.ring)) continue;
    const [x, z] = ringCentre(a.ring);
    cellAt(x, z).areas.push(a);
  }
  for (const s of data.streams) cellAt(s.pts[0], s.pts[1]).streams.push(s);
  for (const w of data.walls) {
    if (w.kind === 2 || w.pts.length < 4 || inScan(w.pts[0], w.pts[1])) continue; // fences are not drawn
    index.addLine(w.pts);
    cellAt(w.pts[0], w.pts[1]).walls.push(w);
  }
  // Where ways meet: what ends there, so a joint gets one disc and paint stops short of it.
  const nodes = new Map();
  const nodeKey = (x, z) => `${Math.round(x * 4)}|${Math.round(z * 4)}`;
  for (const r of data.roads) {
    index.addRoad(r);
    const p = r.pts;
    const n = p.length / 2;
    const mid = Math.floor(n / 2);
    cellAt(p[mid * 2], p[mid * 2 + 1]).roads.push(r);
    for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
      const key = nodeKey(p[i * 2], p[i * 2 + 1]);
      let node = nodes.get(key);
      if (!node) nodes.set(key, (node = { x: p[i * 2], z: p[i * 2 + 1], ends: [], road: 0, walk: 0, foot: 0, plaza: 0, main: false }));
      const dx = p[j * 2] - p[i * 2];
      const dz = p[j * 2 + 1] - p[i * 2 + 1];
      const l = Math.hypot(dx, dz) || 1;
      node.ends.push([dx / l, dz / l]);
      const half = r.width / 2;
      if (r.kind <= ROAD.service) node.road = Math.max(node.road, half);
      if (r.kind <= ROAD.tertiary) {
        node.walk = Math.max(node.walk, half + 5.2);
        node.main = true;
      }
      if (r.kind === ROAD.pedestrian) node.plaza = Math.max(node.plaza, half);
      if (r.kind >= ROAD.footway) node.foot = Math.max(node.foot, half);
    }
  }
  const straight = (node) => !node || (node.ends.length === 2 && node.ends[0][0] * node.ends[1][0] + node.ends[0][1] * node.ends[1][1] < -0.96);
  for (const node of nodes.values()) if (!straight(node) && !inScan(node.x, node.z)) cellAt(node.x, node.z).nodes.push(node);
  for (let i = 0; i < data.crossings.length; i += 4) {
    if (!inScan(data.crossings[i], data.crossings[i + 1])) cellAt(data.crossings[i], data.crossings[i + 1]).crossings.push(i);
  }
  // the statue's square: its channel's wall and the podium stop the car
  const nearSquare = (x, z, r) => data.channels.some((c) => Math.hypot(c.cx - x, c.cz - z) < r);
  for (const c of data.channels) {
    cellAt(c.cx, c.cz).channels.push(c);
    const steps = Math.max(2, Math.ceil(((c.a1 - c.a0) * c.r1) / 2));
    const pts = new Float32Array((steps + 1) * 2);
    for (let k = 0; k <= steps; k++) {
      const a = c.a0 + ((c.a1 - c.a0) * k) / steps;
      pts[k * 2] = c.cx + Math.cos(a) * (c.r1 - 0.15);
      pts[k * 2 + 1] = c.cz + Math.sin(a) * (c.r1 - 0.15);
    }
    index.addLine(pts);
  }
  for (const bd of data.beds) cellAt(bd.cx, bd.cz).beds.push(bd);
  for (const p of data.podiums) {
    cellAt(p.x, p.z).podiums.push(p);
    index.addRing(podiumRing(p));
  }
  // no trees placed by rule in a monument's grounds: within 14 m of a scan there are none
  const nearScan = (x, z) => {
    if (!regions.length) return false;
    for (let k = 0; k < 8; k++) if (inScan(x + Math.cos(k * 0.785) * 14, z + Math.sin(k * 0.785) * 14)) return true;
    return false;
  };
  for (let i = 0; i < data.trees.length; i += 3) {
    const x = data.trees[i];
    const z = data.trees[i + 1];
    if (inScan(x, z) || nearScan(x, z)) continue;
    cellAt(x, z).trees.push(i);
    index.addCircle(x, z, 0.3);
  }
  for (let i = 0; i < data.lamps.length; i += 3) {
    const x = data.lamps[i];
    const z = data.lamps[i + 1];
    if (inScan(x, z)) continue;
    cellAt(x, z).lamps.push(i);
    index.addCircle(x, z, 0.16);
  }
  stats.cells = cells.size;
  onProgress?.(0.4);
  await tick();

  // --- monuments (the few that have no scan): built once, for the whole city -------------------------
  const marks = buildLandmarks(data, T, ringInScan, inScan);
  for (const m of marks.meshes) addStatic(m);
  for (const m of marks.materials) own(m);
  onProgress?.(0.5);
  await tick();

  // --- one square of the city ------------------------------------------------------------------------
  const mtx = new Matrix4();
  const quat = new Quaternion();
  const pos = new Vector3();
  const scl = new Vector3();
  const up = new Vector3(0, 1, 0);
  const tint = new Color();

  /**
   * A courtyard wall along a street: yard after yard, each its own height and colour, each
   * with its gate under a small canopy.
   */
  function yardWall(B, w) {
    const p = w.pts;
    const seed = (Math.round(p[0] * 7) * 73856093) ^ (Math.round(p[1] * 7) * 19349663);
    let yard = 0;
    // the gas pipe: along the top of most runs of wall, up and over each gate
    const gas = rnd(seed, 1) < 0.72;
    const pipeY = w.h + 0.55;
    const pipe = [];
    for (let i = 0; i + 3 < p.length; i += 2) {
      const len = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      if (len < 0.3) continue;
      const ux = (p[i + 2] - p[i]) / len;
      const uz = (p[i + 3] - p[i + 1]) / len;
      const at = (d) => [p[i] + ux * d, p[i + 1] + uz * d];
      for (let from = 0; from < len - 0.01; ) {
        yard++;
        let size = 8 + rnd(seed, yard * 5) * 9;
        if (len - from - size < 5) size = len - from; // no sliver of a yard at the end
        const brick = rnd(seed, yard * 5 + 7) < 0.5;
        const col = brick ? BRICK_TINT[Math.floor(rnd(seed, yard * 5 + 1) * BRICK_TINT.length)] : YARD_WALL[Math.floor(rnd(seed, yard * 5 + 1) * YARD_WALL.length)];
        const wallBatch = brick ? B.yardBrick : B.yard;
        const tile = brick ? 2 : 3;
        const h = w.h + (rnd(seed, yard * 5 + 2) - 0.3) * 0.7;
        const [x0, z0] = at(from);
        const [x1, z1] = at(from + size);
        if (inScan((x0 + x1) / 2, (z0 + z1) / 2)) {
          from += size; // the scan shows what really stands there
          continue;
        }
        if (size >= 6.5) {
          const wide = 2.9 + rnd(seed, yard * 5 + 3) * 0.7;
          const g0 = from + 1 + rnd(seed, yard * 5 + 4) * (size - wide - 2);
          const tall = Math.max(2.2, Math.min(h + 0.25, 2.75));
          const [gx0, gz0] = at(g0);
          const [gx1, gz1] = at(g0 + wide);
          slab(wallBatch, x0, z0, gx0, gz0, 0, h, 0.26, col, { tile });
          slab(wallBatch, gx1, gz1, x1, z1, 0, h, 0.26, col, { tile });
          slab(B.gate, gx0, gz0, gx1, gz1, 0, tall, 0.1, GATE[Math.floor(rnd(seed, yard * 5 + 6) * GATE.length)], { uv: [0, 1, 0, 1] });
          const [cx0, cz0] = at(g0 - 0.3);
          const [cx1, cz1] = at(g0 + wide + 0.3);
          slab(B.roof, cx0, cz0, cx1, cz1, tall + 0.02, tall + 0.14, 0.9, CANOPY, { under: true });
          if (gas) {
            const over = tall + 0.75;
            const [ax, az] = at(g0 - 0.55);
            const [bx, bz] = at(g0 + wide + 0.55);
            pipe.push([x0, pipeY, z0], [ax, pipeY, az], [ax, over, az], [bx, over, bz], [bx, pipeY, bz]);
          }
        } else {
          slab(wallBatch, x0, z0, x1, z1, 0, h, 0.26, col, { tile });
          if (gas) pipe.push([x0, pipeY, z0]);
        }
        // a bracket from the wall's top up to the pipe
        if (gas) beam(B.roof, [x0, h, z0], [x0, pipeY, z0], 0.025, GAS);
        from += size;
      }
      if (gas) pipe.push([p[i + 2], pipeY, p[i + 3]]);
    }
    for (let k = 1; k < pipe.length; k++) beam(B.roof, pipe[k - 1], pipe[k], 0.045, GAS);
  }

  const lastEye = new Vector3(start.x, 0, start.z);
  const lastFocus = new Vector3(start.x, 0, start.z);
  const shadowMat = own(new MeshBasicMaterial());
  let job = null; // the square being built, a step at a time

  /** Build a square at once (the part of the city the ride starts in, and views set by hand). */
  /**
   * The painted street fence of Samarkand: yellow-ochre plaster in panels between white
   * pilasters, a dark red plinth, a white coping; now and then a door.
   */
  function streetFence(B, w) {
    const p = w.pts;
    const seed = (Math.round(p[0] * 7) * 73856093) ^ (Math.round(p[1] * 7) * 19349663);
    // the Registan's enclosure (mapped as a city wall) stands about 3.8 m with its coping, as
    // the photograph from behind it shows; a mapped wall no higher than mapped, the rest 3.1 m
    const h = Math.min(Math.max(w.h, 2.2), w.kind === 1 ? 3.7 : 3.1);
    const body = FENCE_BODY[Math.floor(rnd(seed, 2) * FENCE_BODY.length)];
    let panel = 0;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const len = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      if (len < 0.3) continue;
      const ux = (p[i + 2] - p[i]) / len;
      const uz = (p[i + 3] - p[i + 1]) / len;
      const at = (d) => [p[i] + ux * d, p[i + 1] + uz * d];
      const [ax, az] = at(0);
      const [bx, bz] = at(len);
      if (inScan((ax + bx) / 2, (az + bz) / 2)) continue;
      slab(B.yard, ax, az, bx, bz, 0.55, h, 0.3, body);
      slab(B.yard, ax, az, bx, bz, 0, 0.55, 0.36, FENCE_PLINTH);
      slab(B.yard, ax, az, bx, bz, h, h + 0.12, 0.42, FENCE_WHITE, { under: true });
      const n = Math.max(1, Math.round(len / 4.2));
      for (let k = 0; k <= n; k++) {
        const [c0x, c0z] = at(Math.max(0, (k / n) * len - 0.22));
        const [c1x, c1z] = at(Math.min(len, (k / n) * len + 0.22));
        slab(B.yard, c0x, c0z, c1x, c1z, 0.55, h + 0.02, 0.4, FENCE_WHITE);
        // a door in about one panel in seven
        if (k < n && rnd(seed, panel++) < 0.14) {
          const [d0x, d0z] = at(((k + 0.5) / n) * len - 0.55);
          const [d1x, d1z] = at(((k + 0.5) / n) * len + 0.55);
          slab(B.gate, d0x, d0z, d1x, d1z, 0, 2.15, 0.34, GATE[Math.floor(rnd(seed, panel + 99) * GATE.length)], { uv: [0.25, 0.75, 0, 1] });
        }
      }
    }
  }

  /**
   * A raised kerb along a main street, 16 cm, painted black and white a metre at a time, as
   * Samarkand paints them. It stops where another street opens off this one.
   */
  /**
   * Split one side of a street into runs: tight where a wall or a building stands within `far`
   * metres of the centre line (looking out from `near`), open elsewhere. Sampled every 3 m.
   */
  function sideRuns(p, side, near, far) {
    const off = offsets(p);
    const n = p.length / 2;
    const runs = [];
    let cur = null;
    const add = (x, z, tight) => {
      if (!cur || cur.tight !== tight) {
        const last = cur ? cur.pts.slice(-2) : null;
        cur = { tight, pts: last ? [...last] : [] };
        runs.push(cur);
      }
      cur.pts.push(x, z);
    };
    for (let i = 0; i < n - 1; i++) {
      const ax = p[i * 2];
      const az = p[i * 2 + 1];
      const len = Math.hypot(p[i * 2 + 2] - ax, p[i * 2 + 3] - az);
      const ox = off[i * 2] * side;
      const oz = off[i * 2 + 1] * side;
      const steps = Math.max(1, Math.ceil(len / 3));
      for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
        const x = ax + ((p[i * 2 + 2] - ax) * k) / steps;
        const z = az + ((p[i * 2 + 3] - az) * k) / steps;
        const tight = index.sight(x + ox * near, z + oz * near, x + ox * far, z + oz * far) < 1;
        add(x, z, tight);
      }
    }
    return runs.filter((r) => r.pts.length >= 4);
  }

  /** Which side of a street (-1, 1) faces the statue's square, when it runs round it; else 0. */
  function squareSide(p, half) {
    const sq = data.channels[0];
    if (!sq) return 0;
    const m = Math.floor(p.length / 4);
    const x = p[m * 2];
    const z = p[m * 2 + 1];
    if (Math.hypot(x - sq.cx, z - sq.cz) > 75) return 0;
    const off = offsets(p);
    const d = (s) => Math.hypot(x + off[m * 2] * s * (half + 4) - sq.cx, z + off[m * 2 + 1] * s * (half + 4) - sq.cz);
    return d(1) < d(-1) ? 1 : -1;
  }

  function kerbStones(batch, r, shift) {
    const p = r.pts;
    const off = offsets(p);
    const n = p.length / 2;
    let run = 0;
    for (let i = 0; i < n - 1; i++) {
      const ax = p[i * 2] + off[i * 2] * shift;
      const az = p[i * 2 + 1] + off[i * 2 + 1] * shift;
      const bx = p[i * 2 + 2] + off[i * 2 + 2] * shift;
      const bz = p[i * 2 + 3] + off[i * 2 + 3] * shift;
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      // pieces of two metres (one white and one black), in step with the distance along the street
      let d = Math.ceil(run / 2) * 2 - run;
      if (d > 0.05) d = Math.min(d, len);
      for (let t0 = 0; t0 < len - 0.05; ) {
        const t1 = Math.min(len, t0 === 0 && d > 0.05 ? d : t0 + 2);
        const mx = ax + ((bx - ax) * (t0 + t1)) / (2 * len);
        const mz = az + ((bz - az) * (t0 + t1)) / (2 * len);
        const here = index.roadAt(mx, mz);
        if (!here || here === r || (here.name === r.name && here.kind === r.kind)) {
          const u0 = ((run + t0) % 2) / 2;
          slab(batch, ax + ((bx - ax) * t0) / len, az + ((bz - az) * t0) / len, ax + ((bx - ax) * t1) / len, az + ((bz - az) * t1) / len, 0, 0.16, 0.22, WHITE, {
            uv: [u0, u0 + (t1 - t0) / 2, 0, 0.08],
          });
        }
        t0 = t1;
      }
      run += len;
    }
  }

  /**
   * A Soviet neoclassical building, matched against a photograph of the Samarkand State Institute
   * of Foreign Languages: the facade sheet (textures.js) round the walls, a white cornice and a
   * band over the ground floor, a grey metal hipped roof; and on the longest front (50 m or more)
   * the composition of the photograph. A pavilion at each end brought forward under a pediment
   * with a medallion, rusticated white corners and two columns; between them a colossal white
   * column on every bay; in the middle a portico: a terrace reached by two flights of steps along
   * the front, six free columns, a deep entablature with the institute's name and a pediment.
   */
  function neoclassical(B, bd) {
    const ring = bd.outer;
    const n = ring.length / 2;
    const h = bd.h;
    const sign = ringArea(ring) > 0 ? 1 : -1;
    const GROUND = (h * 4.6) / 15; // the top of the ground floor on the facade sheet
    const ENT = (h * 13.4) / 15; // the foot of the entablature
    let longest = -1;
    let longLen = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const len = Math.hypot(ring[j * 2] - ring[i * 2], ring[j * 2 + 1] - ring[i * 2 + 1]);
      if (len > longLen) [longLen, longest] = [len, i];
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2];
      const az = ring[i * 2 + 1];
      const bx = ring[j * 2];
      const bz = ring[j * 2 + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const ux = (bx - ax) / len;
      const uz = (bz - az) / len;
      const nx = uz * sign;
      const nz = -ux * sign;
      const at = (t, d) => [ax + ux * t + nx * d, az + uz * t + nz * d];
      const main = i === longest && longLen >= 50;
      // bays of about 2.45 m on the main front (a column on each), 3 m elsewhere
      const bays = Math.max(1, Math.round(len / (main ? 2.45 : 3)));
      const bw = len / bays;
      const w = B.neo;
      const base = w.vertexCount;
      w.v(ax, 0, az, nx, 0, nz, 0, 0, WHITE);
      w.v(bx, 0, bz, nx, 0, nz, bays, 0, WHITE);
      w.v(bx, h, bz, nx, 0, nz, bays, 1, WHITE);
      w.v(ax, h, az, nx, 0, nz, 0, 1, WHITE);
      if (sign > 0) w.quad(base, base + 3, base + 2, base + 1);
      else w.quad(base, base + 1, base + 2, base + 3);
      // the cornice (0.65 m out) and the band over the ground floor, run on past the corners
      slab(B.yard, ...at(-0.65, 0.3), ...at(len + 0.65, 0.3), h - 0.42, h + 0.12, 0.7, NEO_WHITE, { under: true });
      slab(B.yard, ...at(-0.12, 0.06), ...at(len + 0.12, 0.06), GROUND, GROUND + 0.4, 0.22, NEO_WHITE, { under: true });
      if (main) {
        // its layout runs from the end nearer the statue's square
        const sq = data.channels[0];
        const fromEnd = !!sq && Math.hypot(bx - sq.cx, bz - sq.cz) < Math.hypot(ax - sq.cx, az - sq.cz);
        mainFront(B, at, len, bw, bays, nx, nz, h, GROUND, ENT, sign, fromEnd);
      }
    }
    if (n === 4 && !bd.holes.length) hipRoof(B.hip, ring, h + 0.1, 3.4, NEO_ROOF);
    else polygon(B.roof, ring, bd.holes, h + 0.1, 1, NEO_ROOF);
  }

  /**
   * The main front: end pavilions, a column on every bay between, the portico. Laid out as the
   * photograph has it, from the end nearer the statue's square: the pavilion 9.6 m, the portico
   * from 26.3 m to 49.8 m, the far pavilion from 62.9 m (of 72.5).
   */
  function mainFront(B, at, len, bw, bays, nx, nz, h, GROUND, ENT, sign, fromEnd) {
    const k = len / 72.5;
    const m = (s0, s1) => (fromEnd ? [len - s1, len - s0] : [s0, s1]);
    const [p00, p01] = m(0, 9.6 * k);
    const [p10, p11] = m(62.9 * k, len);
    const [c0, c1] = m(26.3 * k, 49.8 * k);
    const solid = [[p00, p01], [p10, p11], [c0, c1]];
    for (let q = 1; q < bays; q++) {
      const s = q * bw;
      if (solid.some(([a, b]) => s > a - 0.6 && s < b + 0.6)) continue;
      const [x, z] = at(s, 0.2);
      column(B.roof, x, z, GROUND + 0.4, ENT, 0.3, NEO_WHITE);
    }
    for (const [s0, s1] of [[p00, p01], [p10, p11]]) pavilion(B, at, s0, s1, bw, 0.8, nx, nz, h, GROUND, ENT);
    portico(B, at, c0, c1, bw, nx, nz, h, GROUND, ENT, sign);
  }

  /** A pavilion brought forward at the end of the front, under a pediment with a medallion. */
  function pavilion(B, at, s0, s1, bw, out, nx, nz, h, GROUND, ENT) {
    slab(B.neo, ...at(s0, out / 2), ...at(s1, out / 2), 0, h, out, WHITE, { uv: [s0 / bw, s1 / bw, 0, 1] });
    slab(B.yard, ...at(s0 - 0.4, out + 0.3), ...at(s1 + 0.4, out + 0.3), h - 0.42, h + 0.12, 0.7, NEO_WHITE, { under: true });
    slab(B.yard, ...at(s0 - 0.1, out + 0.06), ...at(s1 + 0.1, out + 0.06), GROUND, GROUND + 0.4, 0.22, NEO_WHITE, { under: true });
    // rusticated white corners: blocks with a groove between
    for (const [q0, q1] of [[s0, s0 + 1.25], [s1 - 1.25, s1]]) {
      for (let y = GROUND + 0.4; y < ENT - 0.3; y += 0.62) {
        slab(B.yard, ...at(q0, out + 0.12), ...at(q1, out + 0.12), y, Math.min(ENT, y + 0.55), 0.24, NEO_WHITE);
      }
    }
    for (const f of [0.38, 0.62]) {
      const [x, z] = at(s0 + (s1 - s0) * f, out + 0.2);
      column(B.roof, x, z, GROUND + 0.4, ENT, 0.3, NEO_WHITE);
    }
    pediment(B, at, s0 - 0.35, s1 + 0.35, out + 0.36, h + 0.12, 4.0, 7, nx, nz, true);
  }

  /**
   * A pediment from s0 to s1 standing at `d` in front of the wall, its foot at y0: the cream
   * tympanum, white cornices along its slopes, a medallion, and its roof running back `back` m.
   */
  function pediment(B, at, s0, s1, d, y0, rise, back, nx, nz, medal) {
    const sm = (s0 + s1) / 2;
    const top = y0 + rise;
    const L = at(s0, d);
    const R = at(s1, d);
    const M = at(sm, d);
    const y = B.yard;
    const v0 = y.vertexCount;
    y.v(L[0], y0, L[1], nx, 0, nz, 0, 0, NEO_CREAM);
    y.v(R[0], y0, R[1], nx, 0, nz, (s1 - s0) / 3, 0, NEO_CREAM);
    y.v(M[0], top, M[1], nx, 0, nz, (s1 - s0) / 6, rise / 3, NEO_CREAM);
    triFacing(y, v0, v0 + 1, v0 + 2, nx, 0, nz);
    const o = (p, yy, out) => [p[0] + nx * out, yy, p[1] + nz * out];
    beam(B.yard, o(L, y0 + 0.05, 0.12), o(M, top + 0.05, 0.12), 0.2, NEO_WHITE);
    beam(B.yard, o(R, y0 + 0.05, 0.12), o(M, top + 0.05, 0.12), 0.2, NEO_WHITE);
    slab(B.yard, ...at(s0, d + 0.05), ...at(s1, d + 0.05), y0 - 0.1, y0 + 0.22, 0.4, NEO_WHITE, { under: true });
    // its roof: two slopes from the raking cornices back into the main roof
    const Lb = at(s0, d - back);
    const Rb = at(s1, d - back);
    const Mb = at(sm, d - back);
    for (const [p, q] of [[L, Lb], [R, Rb]]) {
      facet(B.hip, [[p[0], y0 + 0.2, p[1]], [q[0], y0 + 0.2, q[1]], [Mb[0], top + 0.25, Mb[1]], [M[0], top + 0.25, M[1]]], NEO_ROOF, 2.2);
    }
    if (medal) {
      medallion(B.yard, at, sm, y0 + rise * 0.36, d + 0.05, Math.min(0.85, rise * 0.22), nx, nz, NEO_WHITE);
      medallion(B.yard, at, sm, y0 + rise * 0.36, d + 0.09, Math.min(0.58, rise * 0.15), nx, nz, NEO_BRONZE);
    }
  }

  /** A round plate on a wall, facing out along (nx, nz). */
  function medallion(batch, at, s, cy, d, r, nx, nz, col) {
    const base = batch.vertexCount;
    const [cx, cz] = at(s, d);
    batch.v(cx, cy, cz, nx, 0, nz, 0, 0, col);
    for (let k = 0; k <= 20; k++) {
      const t = (k / 20) * Math.PI * 2;
      const [x, z] = at(s + Math.cos(t) * r, d);
      batch.v(x, cy + Math.sin(t) * r, z, nx, 0, nz, 0, 0, col);
    }
    for (let k = 0; k < 20; k++) triFacing(batch, base, base + 1 + k, base + 2 + k, nx, 0, nz);
  }

  /**
   * The portico in the middle of the front: the block brought forward, a terrace with six free
   * columns on it under a deep entablature that carries the name, a pediment, and two flights of
   * steps along the front up to the terrace, with maroon railings.
   */
  function portico(B, at, c0, c1, bw, nx, nz, h, GROUND, ENT, sign) {
    const OUT = 1.2;
    const TER = 3.2; // the terrace's height
    const DEEP = 4.2; // from the block's face to the front of the entablature
    const sm = (c0 + c1) / 2;
    slab(B.neo, ...at(c0, OUT / 2), ...at(c1, OUT / 2), 0, h, OUT, WHITE, { uv: [c0 / bw, c1 / bw, 0, 1] });
    slab(B.yard, ...at(c0 - 0.1, OUT + 0.06), ...at(c1 + 0.1, OUT + 0.06), GROUND, GROUND + 0.4, 0.22, NEO_WHITE, { under: true });
    const t0 = c0 + 3.2;
    const t1 = c1 - 3.2;
    slab(B.yard, ...at(t0, OUT + DEEP / 2), ...at(t1, OUT + DEEP / 2), 0, TER, DEEP, TERRACOTTA);
    for (let k = 0; k < 6; k++) {
      const [x, z] = at(t0 + 0.6 + ((t1 - t0 - 1.2) * k) / 5, OUT + DEEP - 0.6);
      column(B.roof, x, z, TER, ENT, 0.42, NEO_WHITE);
    }
    // the entablature, from the capitals to 2.4 m over the main cornice
    const E1 = h + 2.4;
    slab(B.yard, ...at(c0 + 0.2, (OUT + DEEP) / 2), ...at(c1 - 0.2, (OUT + DEEP) / 2), ENT, E1, OUT + DEEP, NEO_CREAM, { under: true });
    slab(B.yard, ...at(c0 + 0.1, OUT + DEEP + 0.05), ...at(c1 - 0.1, OUT + DEEP + 0.05), ENT, ENT + 0.55, 0.3, NEO_WHITE, { under: true });
    slab(B.yard, ...at(c0 - 0.3, OUT + DEEP + 0.15), ...at(c1 + 0.3, OUT + DEEP + 0.15), E1 - 0.45, E1 + 0.1, 0.7, NEO_WHITE, { under: true });
    // the name, in bronze letters on the frieze (the picture is 16 times as wide as it is high)
    const nl = Math.min(13.5, (c1 - c0) * 0.72);
    const ny0 = (ENT + 0.55 + E1 - 0.45) / 2 - nl / 32;
    const ny1 = ny0 + nl / 16;
    const [a0x, a0z] = at(sm - nl / 2, OUT + DEEP + 0.21);
    const [a1x, a1z] = at(sm + nl / 2, OUT + DEEP + 0.21);
    const [ul, ur] = sign > 0 ? [1, 0] : [0, 1]; // read from the left as one faces the front
    const g = B.sign;
    const v0 = g.vertexCount;
    g.v(a0x, ny0, a0z, nx, 0, nz, ul, 0, WHITE);
    g.v(a1x, ny0, a1z, nx, 0, nz, ur, 0, WHITE);
    g.v(a1x, ny1, a1z, nx, 0, nz, ur, 1, WHITE);
    g.v(a0x, ny1, a0z, nx, 0, nz, ul, 1, WHITE);
    triFacing(g, v0, v0 + 1, v0 + 2, nx, 0, nz);
    triFacing(g, v0, v0 + 2, v0 + 3, nx, 0, nz);
    pediment(B, at, c0 - 0.1, c1 + 0.1, OUT + DEEP + 0.36, E1 + 0.1, 3.6, 9, nx, nz, false);
    // two flights of steps along the front, from the terrace's ends down to the pavement
    const RISE = 0.135;
    const RUN = 0.42;
    const count = Math.round(TER / RISE);
    const d0 = OUT + 0.4;
    const d1 = OUT + DEEP - 0.2;
    for (const dir of [1, -1]) {
      const top = dir > 0 ? t1 : t0;
      for (let k = 0; k < count; k++) {
        const sa = top + dir * k * RUN;
        slab(B.yard, ...at(sa, (d0 + d1) / 2), ...at(sa + dir * RUN, (d0 + d1) / 2), 0, TER - k * RISE, d1 - d0, STEP);
      }
      const run = count * RUN;
      const railAt = (s, lift) => {
        const [x, z] = at(s, d1 + 0.08);
        return [x, TER * (1 - Math.min(1, Math.abs(s - top) / run)) + lift, z];
      };
      beam(B.roof, railAt(top + dir * run, 1.0), railAt(top, 1.0), 0.05, RAIL);
      beam(B.roof, railAt(top + dir * run, 0.18), railAt(top, 0.18), 0.04, RAIL);
      for (let q = 0; q <= run + 1e-6; q += 0.5) beam(B.roof, railAt(top + dir * q, 0.18), railAt(top + dir * q, 1.0), 0.03, RAIL);
    }
    // the railing along the front of the terrace
    const fr = (s, yy) => {
      const [x, z] = at(s, OUT + DEEP - 0.08);
      return [x, yy, z];
    };
    beam(B.roof, fr(t0, TER + 1.0), fr(t1, TER + 1.0), 0.05, RAIL);
    beam(B.roof, fr(t0, TER + 0.15), fr(t1, TER + 0.15), 0.04, RAIL);
    for (let s = t0; s <= t1 + 1e-6; s += 0.5) beam(B.roof, fr(s, TER + 0.15), fr(s, TER + 1.0), 0.03, RAIL);
  }

  /**
   * A fountain channel round an arc (the statue's square): a dark granite rim on the square's
   * side, the water, a white marble wall on the lawn's side, both ends closed, a jet every 3.1 m.
   */
  function channel(L, B, c) {
    const { cx, cz, r0, r1, a0, a1 } = c;
    const P = (a, r) => [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
    const steps = Math.max(2, Math.ceil(((a1 - a0) * r1) / 1.5));
    const wi = r0 + 0.5;
    const wo = r1 - 0.38; // the water, between the rim and the wall
    // shallow water over a pale floor, greyer than a pond
    const pool = L.pool;
    const base = pool.vertexCount;
    for (let k = 0; k <= steps; k++) {
      const a = a0 + ((a1 - a0) * k) / steps;
      const [ix, iz] = P(a, wi);
      const [ox, oz] = P(a, wo);
      pool.v(ix, 0, iz, 0, 1, 0, 0, 0);
      pool.v(ox, 0, oz, 0, 1, 0, 0, 0);
    }
    for (let k = 0; k < steps; k++) {
      const i = base + k * 2;
      pool.triUp(i, i + 1, i + 3);
      pool.triUp(i, i + 3, i + 2);
    }
    for (let k = 0; k < steps; k++) {
      const a = a0 + ((a1 - a0) * k) / steps;
      const b = a0 + ((a1 - a0) * (k + 1)) / steps;
      slab(B.roof, ...P(a, r0 + 0.26), ...P(b, r0 + 0.26), 0, 0.16, 0.52, GRANITE_DARK);
      slab(B.roof, ...P(a, r1 - 0.2), ...P(b, r1 - 0.2), 0, 0.7, 0.4, MARBLE);
    }
    for (const a of [a0, a1]) slab(B.roof, ...P(a, r0), ...P(a, r1), 0, 0.5, 0.4, MARBLE);
    const mid = r1 - 0.8;
    const count = Math.max(1, Math.floor(((a1 - a0) * mid) / 3.1));
    for (let k = 0; k < count; k++) {
      const a = a0 + ((a1 - a0) * (k + 0.5)) / count;
      const [x, z] = P(a, mid);
      jet(B.jets, x, z, 2.3 + rnd(k + 17, Math.round(cx)) * 0.45);
    }
  }

  /** A crescent bed of flowers: a strip along an arc, its rows running with it, rounded ends. */
  function bed(batch, b) {
    const steps = Math.max(4, Math.ceil(((b.a1 - b.a0) * Math.max(b.rs, b.re)) / 0.8));
    const base = batch.vertexCount;
    let along = 0;
    let prev = null;
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const a = b.a0 + (b.a1 - b.a0) * t;
      const r = b.rs + (b.re - b.rs) * t * t * (3 - 2 * t);
      const half = (b.w / 2) * Math.pow(Math.sin(Math.PI * (0.04 + 0.92 * t)), 0.35);
      const x = b.cx + Math.cos(a) * r;
      const z = b.cz + Math.sin(a) * r;
      if (prev) along += Math.hypot(x - prev[0], z - prev[1]);
      prev = [x, z];
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      batch.v(x - ca * half, 0, z - sa * half, 0, 1, 0, along / 2, 0);
      batch.v(x + ca * half, 0, z + sa * half, 0, 1, 0, along / 2, 1);
    }
    for (let k = 0; k < steps; k++) {
      const i = base + k * 2;
      batch.triUp(i, i + 1, i + 3);
      batch.triUp(i, i + 3, i + 2);
    }
  }

  /** A block on the ground: the statue's podium of red-brown granite, a sign's brown pylon. */
  function podium(batch, p) {
    const ring = podiumRing(p);
    const col = [PODIUM, SIGN_BROWN, NEO_WHITE][p.stone] ?? PODIUM;
    walls(batch, ring, 0, p.h, { metric: 2, col });
    polygon(batch, ring, [], p.h, 2, col);
  }

  /**
   * Flowerbeds round the edge of a park, a few metres in from it, as the city plants them along
   * its lawns: pansies and petunias in yellow, purple, white and red.
   */
  function flowerbeds(batch, ring) {
    const n = ring.length / 2;
    const sign = ringArea(ring) > 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2];
      const az = ring[i * 2 + 1];
      const len = Math.hypot(ring[j * 2] - ax, ring[j * 2 + 1] - az);
      if (len < 14) continue;
      const ux = (ring[j * 2] - ax) / len;
      const uz = (ring[j * 2 + 1] - az) / len;
      // inwards: against the outward normal of the ring
      const nx = -uz * sign;
      const nz = ux * sign;
      const P = (t, d) => [ax + ux * t + nx * d, az + uz * t + nz * d];
      const pts = [P(4, 2.2), P(len - 4, 2.2), P(len - 4, 4.0), P(4, 4.0)];
      if (pts.some(([x, z]) => inScan(x, z) || nearSquare(x, z, 60))) continue;
      const base = batch.vertexCount;
      for (const [x, z] of pts) batch.v(x, 0, z, 0, 1, 0, x / 1.6, z / 1.6);
      batch.triUp(base, base + 1, base + 2);
      batch.triUp(base, base + 2, base + 3);
    }
  }

  /**
   * A fountain: its water, a stone rim half a metre high, and jets rising in a ring.
   */
  function fountain(L, B, ring) {
    polygon(L.water, ring, [], 0, 1);
    const n = ring.length / 2;
    let cx = 0;
    let cz = 0;
    let perimeter = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      cx += ring[i * 2] / n;
      cz += ring[i * 2 + 1] / n;
      perimeter += Math.hypot(ring[j * 2] - ring[i * 2], ring[j * 2 + 1] - ring[i * 2 + 1]);
      slab(B.yard, ring[i * 2], ring[i * 2 + 1], ring[j * 2], ring[j * 2 + 1], 0, 0.5, 0.45, NEO_WHITE);
    }
    const jets = Math.max(3, Math.min(16, Math.round(perimeter / 4.5)));
    for (let k = 0; k < jets; k++) {
      const i = Math.floor((k / jets) * n);
      const x = cx + (ring[i * 2] - cx) * 0.62;
      const z = cz + (ring[i * 2 + 1] - cz) * 0.62;
      const tall = 1.6 + ((k * 7) % 5) * 0.18;
      jet(B.jets, x, z, tall);
    }
    jet(B.jets, cx, cz, 3.2, 0.9);
    // beds of flowers in a ring round it, broken by the paths in
    let radius = 0;
    for (let i = 0; i < n; i++) radius = Math.max(radius, Math.hypot(ring[i * 2] - cx, ring[i * 2 + 1] - cz));
    const r0 = radius + 2.5;
    const r1 = radius + 5;
    for (let k = 0; k < 6; k++) {
      const a0 = (k / 6) * Math.PI * 2 + 0.12;
      const a1 = ((k + 1) / 6) * Math.PI * 2 - 0.12;
      const base = L.flowers.vertexCount;
      const steps = 6;
      for (let t = 0; t <= steps; t++) {
        const a = a0 + ((a1 - a0) * t) / steps;
        for (const r of [r0, r1]) {
          const x = cx + Math.cos(a) * r;
          const z = cz + Math.sin(a) * r;
          L.flowers.v(x, 0, z, 0, 1, 0, x / 1.6, z / 1.6);
        }
      }
      for (let t = 0; t < steps; t++) {
        const i = base + t * 2;
        L.flowers.triUp(i, i + 1, i + 3);
        L.flowers.triUp(i, i + 3, i + 2);
      }
    }
  }

  /** A water jet: three crossed planes carrying the spray (T.jet), `tall` metres high. */
  function jet(batch, x, z, tall, spread = 0.75) {
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI + 0.3;
      const dx = Math.cos(a) * spread;
      const dz = Math.sin(a) * spread;
      const base = batch.vertexCount;
      batch.v(x - dx, 0.04, z - dz, -dz, 0, dx, 0, 0, WHITE);
      batch.v(x + dx, 0.04, z + dz, -dz, 0, dx, 1, 0, WHITE);
      batch.v(x + dx, tall, z + dz, -dz, 0, dx, 1, 1, WHITE);
      batch.v(x - dx, tall, z - dz, -dz, 0, dx, 0, 1, WHITE);
      batch.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }

  /**
   * The low black railing round a park where it meets a street (not across its paths).
   */
  function parkFence(batch, ring) {
    const n = ring.length / 2;
    const sign = ringArea(ring) > 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[i * 2];
      const az = ring[i * 2 + 1];
      const len = Math.hypot(ring[j * 2] - ax, ring[j * 2 + 1] - az);
      if (len < 3) continue;
      const ux = (ring[j * 2] - ax) / len;
      const uz = (ring[j * 2 + 1] - az) / len;
      const nx = uz * sign; // outwards
      const nz = -ux * sign;
      // only where a street runs along this side, and not round the statue's square (its lawn
      // meets the roundabout's kerb with no railing)
      const mx = ax + ux * len * 0.5 + nx * 4;
      const mz = az + uz * len * 0.5 + nz * 4;
      if (nearSquare(mx, mz, 60)) continue;
      const street = index.roadAt(mx, mz);
      if (!street || street.kind > ROAD.service) continue;
      let run = null;
      const flush = (t) => {
        if (run !== null && t - run > 2.4) {
          const P = (q) => [ax + ux * q - nx * 0.4, az + uz * q - nz * 0.4];
          const [x0, z0] = P(run);
          const [x1, z1] = P(t);
          beam(batch, [x0, 0.85, z0], [x1, 0.85, z1], 0.02, FENCE_BLACK);
          beam(batch, [x0, 0.18, z0], [x1, 0.18, z1], 0.015, FENCE_BLACK);
          for (let q = run; q <= t + 0.01; q += 2.4) {
            const [px, pz] = P(Math.min(q, t));
            beam(batch, [px, 0, pz], [px, 0.92, pz], 0.025, FENCE_BLACK);
          }
          for (let q = run + 0.3; q < t; q += 0.3) {
            const [px, pz] = P(q);
            beam(batch, [px, 0.18, pz], [px, 0.85, pz], 0.006, FENCE_BLACK);
          }
        }
        run = null;
      };
      for (let t = 0; t <= len; t += 1.2) {
        const px = ax + ux * t - nx * 0.4;
        const pz = az + uz * t - nz * 0.4;
        const here = index.roadAt(px, pz);
        const open = (here && here.kind >= ROAD.pedestrian) || inScan(px, pz);
        if (open) flush(t);
        else if (run === null) run = t;
      }
      flush(len);
    }
  }

  /** Benches and classic lanterns along a promenade, facing it. */
  function alleyFurniture(batch, r) {
    const p = r.pts;
    const half = r.width / 2;
    let along = rnd(r.pts.length, 5) * 20;
    let side = 1;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const len = Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
      if (len < 0.5) continue;
      const ux = (p[i + 2] - p[i]) / len;
      const uz = (p[i + 3] - p[i + 1]) / len;
      const nx = -uz;
      const nz = ux;
      for (; along < len; along += 13) {
        side = -side;
        const at = (t, d) => [p[i] + ux * t + nx * d * side, p[i + 1] + uz * t + nz * d * side];
        if (inScan(...at(along, 0))) continue;
        if (Math.floor(along / 13) % 2 === 0) {
          // a bench: two black iron ends, a wooden seat and back
          const [b0x, b0z] = at(along - 0.9, half + 0.55);
          const [b1x, b1z] = at(along + 0.9, half + 0.55);
          slab(batch, b0x, b0z, b1x, b1z, 0.42, 0.47, 0.45, BENCH_WOOD, { under: true });
          const [k0x, k0z] = at(along - 0.9, half + 0.8);
          const [k1x, k1z] = at(along + 0.9, half + 0.8);
          slab(batch, k0x, k0z, k1x, k1z, 0.55, 0.9, 0.05, BENCH_WOOD);
          for (const t of [along - 0.8, along + 0.8]) {
            const [e0x, e0z] = at(t, half + 0.33);
            const [e1x, e1z] = at(t, half + 0.82);
            slab(batch, e0x, e0z, e1x, e1z, 0, 0.47, 0.05, FENCE_BLACK);
          }
        } else {
          // a classic lantern: a black post, a crossbar, two lamps
          const [lx, lz] = at(along, half + 0.5);
          column(batch, lx, lz, 0, 3.6, 0.07, FENCE_BLACK);
          const [a0x, a0z] = at(along - 0.55, half + 0.5);
          const [a1x, a1z] = at(along + 0.55, half + 0.5);
          beam(batch, [a0x, 3.5, a0z], [a1x, 3.5, a1z], 0.03, FENCE_BLACK);
          for (const [x, z] of [[a0x, a0z], [a1x, a1z]]) {
            slab(batch, x - 0.13, z, x + 0.13, z, 3.12, 3.45, 0.26, LANTERN_GLASS, { under: true });
            slab(batch, x - 0.17, z, x + 0.17, z, 3.45, 3.52, 0.34, FENCE_BLACK, { under: true });
          }
        }
      }
      along -= len;
    }
  }

  function buildCell(cell) {
    const job = cellJob(cell);
    while (!job.next().done);
  }

  /**
   * Build a square step by step: it yields often, so the frame loop can stop after a few
   * milliseconds and go on in the next frame (a whole square took 50 to 120 ms: a visible hitch).
   * At the end its meshes are shown three at a time: each is sent to the graphics card when it is
   * first drawn.
   */
  function* cellJob(cell) {
    cell.building = true;
    let step = 0;
    const meshes = [];
    const L = {};
    for (const [name, def] of Object.entries(LAYERS)) L[name] = new Batch(!!def.colors);
    const B = { jets: new Batch(true), sign: new Batch(true), neo: new Batch(true), house: new Batch(true), block: new Batch(true), houseBrick: new Batch(true), blockBrick: new Batch(true), roof: new Batch(true), hip: new Batch(true), yard: new Batch(true), yardBrick: new Batch(true), kerbStone: new Batch(true), gate: new Batch(true) };

    for (const a of cell.areas) {
      if (a.kind === AREA.water) polygon(L.water, a.ring, [], 0, 1);
      else if (a.kind === AREA.plaza) polygon(L.plaza, a.ring, [], 0, 3);
      else if (a.kind === AREA.parking) polygon(L.lane, a.ring, [], 0, 5, ASPHALT_TINT[4]);
      else if (a.kind === AREA.fountain) fountain(L, B, a.ring);
      else if (a.kind === AREA.granite) polygon(L.granite, a.ring, [], 0, 2.2);
      else if (a.kind === AREA.paved) polygon(L.paving, a.ring, [], 0, 2.4);
      else if (a.kind === AREA.lawn) polygon(L.green, a.ring, [], 0, 4, LAWN);
      else {
        polygon(L.green, a.ring, [], 0, 4, GREEN[a.kind] ?? WHITE);
        if (a.kind === AREA.park) {
          flowerbeds(L.flowers, a.ring);
          parkFence(B.roof, a.ring);
        }
      }
    }
    for (const c of cell.channels) channel(L, B, c);
    for (const bd of cell.beds) bed(L.beds, bd);
    for (const p of cell.podiums) podium(B.yard, p);
    for (const s of cell.streams) ribbon(L.water, s.pts, s.width / 2, 0, 1);
    for (const node of cell.nodes) {
      if (node.walk) disc(L.paving, node.x, node.z, node.walk, 0, 2.4);
      if (node.road) disc(node.main ? L.asphalt : L.lane, node.x, node.z, node.road, 0, 5, ASPHALT_TINT[node.main ? 2 : 3], 14);
      if (node.plaza) disc(L.plaza, node.x, node.z, node.plaza, 0, 3);
      if (node.foot && !node.road) disc(L.paving, node.x, node.z, node.foot, 0, 2.4, undefined, 8);
    }
    yield;
    for (const r of cell.roads) {
      if (++step % 25 === 0) yield;
      const half = r.width / 2;
      const p = r.pts;
      const n = p.length / 2;
      if (r.kind <= ROAD.service) {
        if (r.kind <= ROAD.tertiary) {
          // a main street of Samarkand: pavement, an aryk, a verge of grass with the trees, kerb;
          // round the statue's square the lawn runs to the kerb, with no pavement on that side
          const inner = squareSide(p, half);
          if (inner) ribbon(L.paving, p, 2.6, 0, 2.4, undefined, { shift: -inner * (half + 2.6) });
          else ribbon(L.paving, p, half + 5.2, 0, 2.4);
          for (const side of [-1, 1]) {
            if (side === inner) {
              kerbStones(B.kerbStone, r, side * (half + 0.11));
              continue;
            }
            // where a fence or a building stands close to the kerb there is no verge: an asphalt
            // pavement runs to it, as behind the Registan
            for (const run of sideRuns(p, side, half + 0.4, half + 8.5)) {
              if (run.tight) {
                ribbon(L.lane, run.pts, 3, 0, 5, ASPHALT_TINT[3], { shift: side * (half + 3.2) });
                continue;
              }
              ribbon(L.verge, run.pts, 1.4, 0, 4, VERGE, { shift: side * (half + 1.7) });
              ribbon(L.aryk, run.pts, 0.22, 0, 1, undefined, { shift: side * (half + 3.38) });
              ribbon(L.kerb, run.pts, 0.06, 0, 1, undefined, { shift: side * (half + 3.1) });
              ribbon(L.kerb, run.pts, 0.06, 0, 1, undefined, { shift: side * (half + 3.66) });
            }
            kerbStones(B.kerbStone, r, side * (half + 0.11));
          }
        }
        if (r.kind <= ROAD.residential) ribbon(L.kerb, p, half + 0.3, 0, 1);
        ribbon(r.kind <= ROAD.tertiary ? L.asphalt : L.lane, p, half, 0, 5, ASPHALT_TINT[r.kind]);
      } else {
        // paths: only the stretches outside the scans (inside, the scan shows the real ones)
        const batch = r.kind === ROAD.pedestrian ? L.plaza : L.paving;
        const tile = r.kind === ROAD.pedestrian ? 3 : 2.4;
        let piece = [];
        for (let i = 0; i < n; i++) {
          if (inScan(p[i * 2], p[i * 2 + 1])) {
            if (piece.length >= 4) ribbon(batch, piece, half, 0, tile);
            piece = [];
          } else {
            piece.push(p[i * 2], p[i * 2 + 1]);
          }
        }
        if (piece.length >= 4) ribbon(batch, piece, half, 0, tile);
      }
      if (r.kind === ROAD.footway && r.width >= 4) alleyFurniture(B.roof, r);
      // paint: stops ten metres short of a junction
      if (r.kind > ROAD.tertiary) continue;
      const from = straight(nodes.get(nodeKey(p[0], p[1]))) ? 0 : 10;
      const to = straight(nodes.get(nodeKey(p[n * 2 - 2], p[n * 2 - 1]))) ? 0 : 10;
      if (r.kind === ROAD.tertiary) {
        dashes(L.paint, p, 0.07, 0, PAINT, { dash: 3, gap: 4.5, from, to });
      } else if (r.oneway) {
        dashes(L.paint, p, 0.07, 0, PAINT, { dash: 3, gap: 6, from, to });
        if (half > 5.4) for (const s of [-1, 1]) dashes(L.paint, p, 0.07, 0, PAINT, { shift: (s * half) / 2.6, dash: 3, gap: 6, from, to });
      } else {
        for (const s of [-0.17, 0.17]) ribbon(L.paint, p, 0.06, 0, 1, PAINT, { shift: s, from, to });
        if (half > 5.4) for (const s of [-1, 1]) dashes(L.paint, p, 0.07, 0, PAINT, { shift: (s * half) / 2, dash: 3, gap: 6, from, to });
      }
    }
    yield;
    // zebra crossings, where the map has them
    for (const i of cell.crossings) {
      const x = data.crossings[i];
      const z = data.crossings[i + 1];
      const a = data.crossings[i + 2];
      const half = data.crossings[i + 3] / 2;
      const ux = Math.cos(a);
      const uz = Math.sin(a);
      for (let s = -half + 0.6; s <= half - 0.6; s += 1.0) {
        const cx = x - uz * s;
        const cz = z + ux * s;
        const base = L.paint.vertexCount;
        for (const [al, ac] of [[-1.6, -0.25], [-1.6, 0.25], [1.6, 0.25], [1.6, -0.25]]) {
          L.paint.v(cx + ux * al - uz * ac, 0, cz + uz * al + ux * ac, 0, 1, 0, 0, 0, PAINT);
        }
        L.paint.triUp(base, base + 1, base + 2);
        L.paint.triUp(base, base + 2, base + 3);
      }
    }

    yield;
    for (const bd of cell.buildings) {
      if (++step % 30 === 0) yield;
      if (bd.neo) {
        neoclassical(B, bd);
        continue;
      }
      const homely = bd.kind === BUILDING.house || bd.kind === BUILDING.shed;
      // fired yellow brick for half the houses and many blocks; the rest plastered and painted
      const brick = rnd(bd.seed, 9) < (bd.kind === BUILDING.house ? 0.55 : bd.kind === BUILDING.block ? 0.45 : bd.kind === BUILDING.civic ? 0.3 : 0);
      const palette = brick ? BRICK_TINT : (WALL[WALL_KEYS[bd.kind]] ?? WALL.house);
      const col = palette[Math.floor(rnd(bd.seed, 1) * palette.length)];
      const four = bd.outer.length === 8 && !bd.holes.length;
      // hipped: most small houses, and a building the map file marks so (the institute's low wing)
      const hip = (bd.hip && four) || (homely && four && bd.h < 8.5 && Math.abs(ringArea(bd.outer)) < 420 && rnd(bd.seed, 2) < 0.78);
      const rise = hip ? (bd.hip ? 2.2 : 0.9 + rnd(bd.seed, 3) * 0.7) : 0;
      const eaves = bd.h - rise;
      const batch = homely ? (brick ? B.houseBrick : B.house) : brick ? B.blockBrick : B.block;
      const opt = { bay: homely ? 3.6 : 3.3, storey: 3.1, col, seed: bd.seed };
      facadeWalls(batch, bd.outer, eaves, opt);
      for (const h of bd.holes) facadeWalls(batch, h, eaves, { ...opt, solidInside: false });
      if (bd.kind === BUILDING.block && bd.h > 8) balconies(B.yard, B.roof, bd.outer, eaves, 3.1, 3.3, bd.seed);
      if (hip) hipRoof(B.hip, bd.outer, eaves, rise, bd.hip ? NEO_ROOF : ROOF_METAL[Math.floor(rnd(bd.seed, 4) * ROOF_METAL.length)]);
      else polygon(B.roof, bd.outer, bd.holes, bd.h, 1, ROOF_FLAT[Math.floor(rnd(bd.seed, 5) * ROOF_FLAT.length)]);
    }
    // garden and city walls
    yield;
    for (const w of cell.walls) {
      if (++step % 12 === 0) yield;
      if (w.kind === 3) {
        yardWall(B, w);
        continue;
      }
      // mapped walls in the city (the Registan's enclosure is mapped as a city wall) are the
      // painted street fence too
      if (w.kind === 4 || w.kind === 0 || w.kind === 1) {
        streetFence(B, w);
        continue;
      }
      const thick = w.kind === 1 ? 0.9 : 0.2;
      const off = offsets(w.pts);
      const n = w.pts.length / 2;
      const ring = new Float32Array(n * 4);
      for (let i = 0; i < n; i++) {
        ring[i * 2] = w.pts[i * 2] + off[i * 2] * thick;
        ring[i * 2 + 1] = w.pts[i * 2 + 1] + off[i * 2 + 1] * thick;
        const j = 2 * n - 1 - i;
        ring[j * 2] = w.pts[i * 2] - off[i * 2] * thick;
        ring[j * 2 + 1] = w.pts[i * 2 + 1] - off[i * 2 + 1] * thick;
      }
      const col = w.kind === 1 ? CITY_WALL : GARDEN_WALL;
      walls(B.roof, ring, 0, w.h, { metric: 2, col });
      polygon(B.roof, ring, [], w.h, 1, col);
    }
    for (const [name, def] of Object.entries(LAYERS)) {
      const m = L[name].mesh(def.mat, { order: def.order, name: `ground:${name}` });
      if (m) meshes.push(m);
      yield;
    }
    for (const [name, mat] of Object.entries(SOLIDS)) {
      const m = B[name].mesh(mat, { name: `cell:${name}` });
      if (m) meshes.push(m);
      yield;
    }
    for (const m of meshes) m.layers.set(VIEW_LAYER);
    // The sun's shadow: the same solids as bare positions, cut into squares of 100 m and seen
    // only by the shadow camera, which then draws the few squares round the car instead of the
    // whole 400 m square.
    meshes.push(...shadowCasters(cell, Object.values(B).filter((b) => b !== B.jets && b !== B.sign))); // water and letters cast none
    yield;

    // trees: three shapes, each at three levels of detail, plus the near ones' shadows. Each
    // level holds the trees of the small squares that are at that distance; when a square
    // changes level its trees are copied over (refill).
    const forest = [];
    if (cell.trees.length) {
      // which shape each tree is: tall ones are plane trees and poplars, the rest round crowns
      const byShape = Array.from({ length: kit.count }, () => []);
      for (const i of cell.trees) {
        const size = data.trees[i + 2];
        const r = rnd(i, 7);
        // early spring: plane trees mostly bare (shape 0), some opening their leaves (5)
        byShape[size === 5 ? 0 : size === 4 || size === 6 ? 4 : size === 3 ? 3 : size === 2 ? (r < 0.25 ? 2 : r < 0.7 ? 0 : 5) : size === 1 ? (r < 0.2 ? 0 : r < 0.4 ? 5 : 1) : 1].push(i);
      }
      for (let shape = 0; shape < byShape.length; shape++) {
        const list = byShape[shape];
        if (!list.length) continue;
        const n = list.length;
        const mats = new Float32Array(n * 16);
        const cols = new Float32Array(n * 3);
        const sub = new Uint8Array(n);
        list.forEach((i, k) => {
          const size = data.trees[i + 2];
          const height = size === 5 ? 19 + rnd(i, 1) * 5 : size === 6 ? 7 + rnd(i, 1) * 1.2 : shape === 4 ? 4.6 + rnd(i, 1) * 1.2 : shape === 3 ? 5.5 + rnd(i, 1) * 6 : shape === 2 ? 14 + rnd(i, 1) * 7 : [5.6, 8.6, 12][size] + rnd(i, 1) * [2.2, 3, 4.5][size];
          const girth = height * (size === 5 ? 0.62 : shape === 4 ? 0.85 : shape === 3 ? 0.95 : 0.9 + rnd(i, 2) * 0.26);
          quat.setFromAxisAngle(up, rnd(i, 3) * Math.PI * 2);
          mtx.compose(pos.set(data.trees[i], 0, data.trees[i + 1]), quat, scl.set(girth, height, girth));
          mtx.toArray(mats, k * 16);
          // each tree its own green, close to white so the limewash stays white; the big clipped
          // balls behind the Registan are a deep green, as photographed
          const v = size === 6 ? 0.58 + rnd(i, 4) * 0.08 : 0.8 + rnd(i, 4) * 0.22;
          cols[k * 3] = v * (0.95 + rnd(i, 5) * 0.12);
          cols[k * 3 + 1] = v;
          cols[k * 3 + 2] = v * (0.9 + rnd(i, 6) * 0.12);
          sub[k] = subOf(cell, data.trees[i], data.trees[i + 1]);
        });
        const make = (g, layer, cast, receive) => {
          const m = new InstancedMesh(g, kit.materials[shape], n);
          m.instanceColor = new InstancedBufferAttribute(new Float32Array(n * 3), 3);
          m.count = 0;
          m.visible = false;
          m.matrixAutoUpdate = false;
          m.castShadow = cast;
          m.receiveShadow = receive;
          m.layers.set(layer);
          m.name = cast ? 'trees:shadow' : 'trees';
          meshes.push(m);
          return m;
        };
        forest.push({
          n,
          mats,
          cols,
          sub,
          lods: kit.shapes[shape].map((g, level) => make(g, VIEW_LAYER, false, level < 2)),
          shadow: make(kit.shapes[shape][1], SHADOW_LAYER, true, false),
        });
        yield;
      }
    }
    if (cell.lamps.length) {
      const lamps = new InstancedMesh(lampGeo, lampMat, cell.lamps.length);
      cell.lamps.forEach((i, k) => {
        quat.setFromAxisAngle(up, data.lamps[i + 2]);
        mtx.compose(pos.set(data.lamps[i], 0, data.lamps[i + 1]), quat, scl.set(1, 1, 1));
        lamps.setMatrixAt(k, mtx);
      });
      lamps.instanceMatrix.needsUpdate = true;
      lamps.computeBoundingSphere();
      lamps.matrixAutoUpdate = false;
      lamps.castShadow = true;
      lamps.layers.set(VIEW_LAYER);
      lamps.layers.enable(SHADOW_LAYER); // few and thin: the whole square's lamps cast
      lamps.name = 'lamps';
      meshes.push(lamps);
    }
    for (const m of meshes) m.updateMatrix();
    const built = { meshes, forest, levels: new Uint8Array(SUBS * SUBS).fill(255), shade: new Uint8Array(SUBS * SUBS) };
    cell.built = built;
    cell.building = false;
    if (classify(cell)) refill(built);
    stats.built++;
    for (let i = 0; i < meshes.length; i++) {
      if (cell.built !== built) return; // let go of again before it was all shown
      group.add(meshes[i]);
      if (i % 3 === 2) yield 'shown';
    }
  }

  /** Which small square of a square a point is in (0 .. SUBS * SUBS - 1). */
  function subOf(cell, x, z) {
    const ix = Math.min(SUBS - 1, Math.max(0, Math.floor((x - cell.cx + CELL / 2) / SUB)));
    const iz = Math.min(SUBS - 1, Math.max(0, Math.floor((z - cell.cz + CELL / 2) / SUB)));
    return ix + iz * SUBS;
  }

  /**
   * Shadow casters of a square: every triangle of its solids, sorted into its small squares.
   * One array of positions and one of indices for the whole square; each small square is a
   * mesh drawing its own run of the indices, with its own bounds for the shadow camera's culling.
   */
  function shadowCasters(cell, batches) {
    let verts = 0;
    for (const b of batches) verts += b.vertexCount;
    if (!verts) return [];
    const position = new Float32Array(verts * 3);
    const lists = Array.from({ length: SUBS * SUBS }, () => []);
    const bounds = Array.from({ length: SUBS * SUBS }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
    let base = 0;
    for (const b of batches) {
      const p = b.p;
      position.set(p, base * 3);
      const idx = b.i;
      for (let t = 0; t < idx.length; t += 3) {
        const a = idx[t];
        const c = idx[t + 1];
        const d = idx[t + 2];
        const s = subOf(cell, (p[a * 3] + p[c * 3] + p[d * 3]) / 3, (p[a * 3 + 2] + p[c * 3 + 2] + p[d * 3 + 2]) / 3);
        lists[s].push(a + base, c + base, d + base);
        const bb = bounds[s];
        for (const v of [a, c, d]) {
          for (let k = 0; k < 3; k++) {
            const q = p[v * 3 + k];
            if (q < bb[k]) bb[k] = q;
            if (q > bb[k + 3]) bb[k + 3] = q;
          }
        }
      }
      base += b.vertexCount;
    }
    const total = lists.reduce((sum, l) => sum + l.length, 0);
    const index = new BufferAttribute(verts > 65535 ? new Uint32Array(total) : new Uint16Array(total), 1);
    const positions = new BufferAttribute(position, 3);
    const out = [];
    let at = 0;
    lists.forEach((l, s) => {
      if (!l.length) return;
      index.array.set(l, at);
      const g = new BufferGeometry();
      g.setAttribute('position', positions);
      g.setIndex(index);
      g.setDrawRange(at, l.length);
      const bb = bounds[s];
      g.boundingSphere = new Sphere(new Vector3((bb[0] + bb[3]) / 2, (bb[1] + bb[4]) / 2, (bb[2] + bb[5]) / 2), Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]) / 2 + 0.01);
      const m = new Mesh(g, shadowMat);
      m.castShadow = true;
      m.receiveShadow = false;
      m.layers.set(SHADOW_LAYER);
      m.matrixAutoUpdate = false;
      m.name = 'shadow';
      out.push(m);
      at += l.length;
    });
    return out;
  }

  /**
   * The level of detail of each small square (from the eye) and whether it is inside the sun's
   * shadow (from the point the picture is about). True when anything changed.
   */
  function classify(cell) {
    const built = cell.built;
    if (!built.forest.length) return false;
    let changed = false;
    const x0 = cell.cx - CELL / 2;
    const z0 = cell.cz - CELL / 2;
    for (let s = 0; s < SUBS * SUBS; s++) {
      const sx = x0 + ((s % SUBS) + 0.5) * SUB;
      const sz = z0 + (Math.floor(s / SUBS) + 0.5) * SUB;
      const d = Math.hypot(Math.max(Math.abs(lastEye.x - sx) - SUB / 2, 0), Math.max(Math.abs(lastEye.z - sz) - SUB / 2, 0));
      const was = built.levels[s];
      // a little further to leave a level than to enter it: no flicker on the line between
      const level = d < (was === 0 ? NEAR + 15 : NEAR) ? 0 : d < (was <= 1 ? MID + 25 : MID) ? 1 : 2;
      const f = Math.hypot(Math.max(Math.abs(lastFocus.x - sx) - SUB / 2, 0), Math.max(Math.abs(lastFocus.z - sz) - SUB / 2, 0));
      const shade = f < SHADOW_R ? 1 : 0;
      if (level !== was || shade !== built.shade[s]) {
        built.levels[s] = level;
        built.shade[s] = shade;
        changed = true;
      }
    }
    return changed;
  }

  /** Copy each tree into the level its small square is at, and into the shadow when near. */
  function refill(built) {
    for (const f of built.forest) {
      const counts = [0, 0, 0];
      let shade = 0;
      const dst = f.lods.map((m) => m.instanceMatrix.array);
      const dcol = f.lods.map((m) => m.instanceColor.array);
      const sdst = f.shadow.instanceMatrix.array;
      for (let k = 0; k < f.n; k++) {
        const s = f.sub[k];
        const level = built.levels[s];
        const to = counts[level]++;
        const m = dst[level];
        for (let j = 0; j < 16; j++) m[to * 16 + j] = f.mats[k * 16 + j];
        const c = dcol[level];
        c[to * 3] = f.cols[k * 3];
        c[to * 3 + 1] = f.cols[k * 3 + 1];
        c[to * 3 + 2] = f.cols[k * 3 + 2];
        if (built.shade[s]) {
          for (let j = 0; j < 16; j++) sdst[shade * 16 + j] = f.mats[k * 16 + j];
          shade++;
        }
      }
      f.lods.forEach((m, level) => {
        m.count = counts[level];
        m.visible = counts[level] > 0;
        if (!m.visible) return;
        m.instanceMatrix.needsUpdate = true;
        m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
      });
      f.shadow.count = shade;
      f.shadow.visible = shade > 0;
      if (shade) {
        f.shadow.instanceMatrix.needsUpdate = true;
        f.shadow.computeBoundingSphere();
      }
    }
  }

  function dropCell(cell) {
    for (const m of cell.built.meshes) {
      m.removeFromParent();
      if (m.isInstancedMesh) m.dispose(); // its geometry is shared
      else m.geometry.dispose();
    }
    cell.built = null;
    stats.built--;
  }

  /** Distance from a point to a square of the city (0 inside it). */
  const reach = (cell, x, z) => Math.hypot(Math.max(Math.abs(x - cell.cx) - CELL / 2, 0), Math.max(Math.abs(z - cell.cz) - CELL / 2, 0));

  // the part of the city the ride starts in stands before the first picture
  for (const cell of cells.values()) if (reach(cell, start.x, start.z) < 520) buildCell(cell);
  onProgress?.(0.85);
  await tick();

  // --- light ---------------------------------------------------------------------------------
  const sky = await skyJob;
  const sun = new DirectionalLight('#fff1dc', 8.5);
  sun.castShadow = true;
  const mapSize = high && !weak ? 4096 : 2048;
  const shadowReach = weak || !high ? 95 : 150; // metres from the middle of the shadowed square to its edge
  sun.shadow.mapSize.set(mapSize, mapSize);
  Object.assign(sun.shadow.camera, { left: -shadowReach, right: shadowReach, top: shadowReach, bottom: -shadowReach, near: 60, far: 640 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.07;
  sun.shadow.radius = 2.4;
  // the shadow camera draws the near squares' casters and the car, not the picture's meshes
  sun.shadow.camera.layers.set(SHADOW_LAYER);
  sun.shadow.camera.layers.enable(0);
  group.add(sun, sun.target);
  // What the sunlit ground throws back up, and the open sky's own light: a wall in shadow
  // stands in both, and the photographed sky alone (its lower half is not this city) left
  // such walls far too dark.
  const fill = new HemisphereLight('#cfe0ff', '#c9b79a', 1.3);
  group.add(fill);
  // light space: two directions across the sun's rays, to move the shadowed square in whole texels
  const lightRight = new Vector3().crossVectors(up, SUN_DIR).normalize();
  const lightUp = new Vector3().crossVectors(SUN_DIR, lightRight).normalize();
  const texel = (shadowReach * 2) / mapSize;
  const snapped = new Vector3();
  // haze: the air closes just where the built city ends
  const fog = new Fog(HORIZON.clone(), 240, BUILD + 60);

  onProgress?.(1);
  return {
    group,
    index,
    sun,
    fog,
    sky,
    stats,
    reach: shadowReach,
    /**
     * Each frame: keep the shadowed square around `focus`, build the city that has come near
     * (one square a frame, nearest first), let go of what is far, and show nearby trees in full.
     * @param {Vector3} focus the point the picture is about (a little ahead of the car)
     * @param {Vector3} eye the camera
     * @param {number} [budget] squares to build at most in this call
     */
    update(focus, eye, budget = 1) {
      const a = Math.round(focus.dot(lightRight) / texel) * texel;
      const c = Math.round(focus.dot(lightUp) / texel) * texel;
      snapped.copy(lightRight).multiplyScalar(a).addScaledVector(lightUp, c).addScaledVector(SUN_DIR, focus.dot(SUN_DIR));
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(SUN_DIR, 330);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
      lastEye.copy(eye);
      lastFocus.copy(focus);
      const want = [];
      for (const cell of cells.values()) {
        const d = reach(cell, eye.x, eye.z);
        if (!cell.built) {
          if (d < BUILD && !cell.building) want.push([d, cell]);
          continue;
        }
        if (d > DROP) {
          dropCell(cell);
          continue;
        }
        if (classify(cell)) refill(cell.built);
      }
      if (budget > 1) {
        // a view set by hand: everything in reach, now
        if (job) while (!job.next().done);
        job = null;
        for (const [, cell] of want) buildCell(cell);
        return 0;
      }
      if (!job && want.length) {
        want.sort((p, q) => p[0] - q[0]);
        job = cellJob(want[0][1]);
      }
      if (job) {
        const until = performance.now() + SLICE_MS;
        for (;;) {
          const r = job.next();
          if (r.done) {
            job = null;
            break;
          }
          if (r.value === 'shown' || performance.now() > until) break;
        }
      }
      return want.length + (job ? 1 : 0); // squares still waiting
    },
    dispose() {
      job = null;
      for (const cell of cells.values()) if (cell.built) dropCell(cell);
      group.removeFromParent();
      for (const d of disposables) d.dispose?.();
      for (const t of Object.values(T)) (t.map ?? t).dispose?.(), t.rough?.dispose?.();
      disposeSurfaces(S);
      sky.dispose();
      sun.dispose();
    },
  };
}
