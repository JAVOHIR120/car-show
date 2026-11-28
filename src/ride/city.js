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
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Float32BufferAttribute,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PMREMGenerator,
  Quaternion,
  Vector3,
} from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl } from '../assetUrl.js';
import { clampHalfFloatPeaks } from '../scene/environment.js';
import { makeTextures } from './textures.js';
import { loadSurfaces, disposeSurfaces } from './materials.js';
import { buildLandmarks } from './landmarks.js';
import { makeTreeKit } from './trees.js';
import { CityIndex } from './collision.js';
import { Batch, polygon, ribbon, dashes, disc, walls, offsets, ringCentre, ringArea, triFacing } from './geom.js';
import { BUILDING, ROAD, AREA, rnd } from './cityData.js';

const CELL = 400; // metres: the city is built and dropped in squares of this size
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
// slate ("shifer") roofs: grey, weathered, and painted red-brown
const ROOF_SLATE = colors(['#ffffff', '#d9d6cf', '#c4c0b8', '#e9c6b4', '#c79a86', '#b9b6ae']);
const GARDEN_WALL = new Color('#d6cab3');
const CITY_WALL = new Color('#b89a6c');
const WHITE = new Color('#ffffff');
// real asphalt, a shade apart by the class of road (fresh on the main streets, bleached in the lanes)
const ASPHALT_TINT = [new Color(0.8, 0.8, 0.82), new Color(0.84, 0.84, 0.85), new Color(0.92, 0.92, 0.92), WHITE, new Color(1, 0.98, 0.95)];
const GREEN = { [AREA.park]: new Color('#ffffff'), [AREA.wood]: new Color('#b9c79a'), [AREA.pitch]: new Color('#d8f0b0'), [AREA.grave]: new Color('#e6e0c0') };
const PAINT = new Color('#ecebe4');
// courtyard walls: whitewash, cream, clay, bare render; and the painted steel of their gates
const YARD_WALL = colors(['#efe9dc', '#e4d8c0', '#d9c8a8', '#c9b796', '#e8e2d6', '#cfc9be', '#dfd0b2', '#f3efe6']);
const GATE = colors(['#3d6aa8', '#2f7f8c', '#4c8a5e', '#7a5236', '#8a3d32', '#c9ccd0', '#5b6770', '#2f5d8f']);
const CANOPY = new Color('#8a8479');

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
  const pole = tint(new CylinderGeometry(0.06, 0.1, 8.2, 8).toNonIndexed(), [0.03, 0.035, 0.04]);
  pole.translate(0, 4.1, 0);
  const arm = tint(new BoxGeometry(0.08, 0.08, 1.9).toNonIndexed(), [0.03, 0.035, 0.04]);
  arm.translate(0, 8.15, 0.9);
  const head = tint(new BoxGeometry(0.34, 0.12, 0.7).toNonIndexed(), [0.55, 0.55, 0.52]);
  head.translate(0, 8.12, 1.85);
  const g = mergeGeometries([pole, arm, head]);
  pole.dispose();
  arm.dispose();
  head.dispose();
  return g;
}

/** The photographed sky: the picture behind everything, and (sun taken out) the light. */
async function loadSky(renderer, quality) {
  const url = assetUrl(`hdri/kloofendal_48d_partly_cloudy_puresky_${quality === 'high' ? '2k' : '1k'}.hdr`);
  const hdr = await new HDRLoader().loadAsync(url);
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
export async function buildCity({ renderer, data, quality, onProgress, regions = [], start = { x: 0, z: 0 } }) {
  const high = quality === 'high';
  // how far the city stands built around the eye, and where it is let go again
  const BUILD = high ? 1300 : 760;
  const DROP = BUILD + CELL * 0.8;
  const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), high ? 16 : 4);
  const [S, kit] = await Promise.all([loadSurfaces(anisotropy), makeTreeKit(anisotropy)]);
  const T = makeTextures(anisotropy, S.wall.map.image, high ? 1024 : 512);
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
    plaza: { mat: layer(3, { ...S.plaza, roughness: 0.86 }), order: 3 },
    paving: { mat: layer(4, { ...S.pavers, roughness: 0.9 }), order: 4 },
    kerb: { mat: layer(5, { color: '#b9b5ab', roughness: 0.82 }), order: 5 },
    lane: { mat: layer(6, { ...S.lane, vertexColors: true, roughness: 0.95 }), order: 6, colors: true },
    asphalt: { mat: layer(7, { ...S.asphalt, vertexColors: true, roughness: 0.9 }), order: 7, colors: true },
    paint: { mat: layer(8, { vertexColors: true, roughness: 0.62 }), order: 8, colors: true },
  };
  // the facade sheets mark their glass as polished metal: it mirrors the sky
  const wallMat = (t) => own(new MeshStandardMaterial({ map: t.map, roughnessMap: t.rough, metalnessMap: t.rough, roughness: 1, metalness: 1, vertexColors: true }));
  const SOLIDS = {
    house: wallMat(T.house),
    block: wallMat(T.block),
    roof: own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.74 })),
    hip: own(new MeshStandardMaterial({ ...S.roof, vertexColors: true, roughness: 0.82 })),
    yard: own(new MeshStandardMaterial({ map: T.plaster, vertexColors: true, roughness: 0.95 })),
    gate: own(new MeshStandardMaterial({ map: T.gate, vertexColors: true, roughness: 0.5, metalness: 0.35 })),
  };
  const lampGeo = own(lampGeometry());
  const lampMat = own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 }));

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
    addStatic(sheet.mesh(own(new MeshStandardMaterial({ ...S.ground, roughness: 0.97, color: '#e2dccf' })), { name: 'ground' }));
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
        node.walk = Math.max(node.walk, half + 2.6);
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
  for (let i = 0; i < data.trees.length; i += 3) {
    const x = data.trees[i];
    const z = data.trees[i + 1];
    if (inScan(x, z)) continue;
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
        const col = YARD_WALL[Math.floor(rnd(seed, yard * 5 + 1) * YARD_WALL.length)];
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
          slab(B.yard, x0, z0, gx0, gz0, 0, h, 0.26, col);
          slab(B.yard, gx1, gz1, x1, z1, 0, h, 0.26, col);
          slab(B.gate, gx0, gz0, gx1, gz1, 0, tall, 0.1, GATE[Math.floor(rnd(seed, yard * 5 + 6) * GATE.length)], { uv: [0, 1, 0, 1] });
          const [cx0, cz0] = at(g0 - 0.3);
          const [cx1, cz1] = at(g0 + wide + 0.3);
          slab(B.roof, cx0, cz0, cx1, cz1, tall + 0.02, tall + 0.14, 0.9, CANOPY, { under: true });
        } else {
          slab(B.yard, x0, z0, x1, z1, 0, h, 0.26, col);
        }
        from += size;
      }
    }
  }

  function buildCell(cell) {
    const meshes = [];
    const L = {};
    for (const [name, def] of Object.entries(LAYERS)) L[name] = new Batch(!!def.colors);
    const B = { house: new Batch(true), block: new Batch(true), roof: new Batch(true), hip: new Batch(true), yard: new Batch(true), gate: new Batch(true) };

    for (const a of cell.areas) {
      if (a.kind === AREA.water) polygon(L.water, a.ring, [], 0, 1);
      else if (a.kind === AREA.plaza) polygon(L.plaza, a.ring, [], 0, 3);
      else if (a.kind === AREA.parking) polygon(L.lane, a.ring, [], 0, 5, ASPHALT_TINT[4]);
      else polygon(L.green, a.ring, [], 0, 4, GREEN[a.kind] ?? WHITE);
    }
    for (const s of cell.streams) ribbon(L.water, s.pts, s.width / 2, 0, 1);
    for (const node of cell.nodes) {
      if (node.walk) disc(L.paving, node.x, node.z, node.walk, 0, 2.4);
      if (node.road) disc(node.main ? L.asphalt : L.lane, node.x, node.z, node.road, 0, 5, ASPHALT_TINT[node.main ? 2 : 3], 14);
      if (node.plaza) disc(L.plaza, node.x, node.z, node.plaza, 0, 3);
      if (node.foot && !node.road) disc(L.paving, node.x, node.z, node.foot, 0, 2.4, undefined, 8);
    }
    for (const r of cell.roads) {
      const half = r.width / 2;
      const p = r.pts;
      const n = p.length / 2;
      if (r.kind <= ROAD.service) {
        if (r.kind <= ROAD.tertiary) ribbon(L.paving, p, half + 2.6, 0, 2.4);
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

    for (const bd of cell.buildings) {
      const homely = bd.kind === BUILDING.house || bd.kind === BUILDING.shed;
      const palette = WALL[WALL_KEYS[bd.kind]] ?? WALL.house;
      const col = palette[Math.floor(rnd(bd.seed, 1) * palette.length)];
      const four = bd.outer.length === 8 && !bd.holes.length;
      const hip = homely && four && bd.h < 8.5 && Math.abs(ringArea(bd.outer)) < 420 && rnd(bd.seed, 2) < 0.78;
      const rise = hip ? 0.9 + rnd(bd.seed, 3) * 0.7 : 0;
      const eaves = bd.h - rise;
      const batch = homely ? B.house : B.block;
      const opt = { bay: homely ? 3.6 : 3.3, storey: 3.1, col, seed: bd.seed };
      facadeWalls(batch, bd.outer, eaves, opt);
      for (const h of bd.holes) facadeWalls(batch, h, eaves, { ...opt, solidInside: false });
      if (hip) hipRoof(B.hip, bd.outer, eaves, rise, ROOF_SLATE[Math.floor(rnd(bd.seed, 4) * ROOF_SLATE.length)]);
      else polygon(B.roof, bd.outer, bd.holes, bd.h, 1, ROOF_FLAT[Math.floor(rnd(bd.seed, 5) * ROOF_FLAT.length)]);
    }
    // garden and city walls
    for (const w of cell.walls) {
      if (w.kind === 3) {
        yardWall(B, w);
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
    }
    for (const [name, mat] of Object.entries(SOLIDS)) {
      const m = B[name].mesh(mat, { cast: true, name: `cell:${name}` });
      if (m) meshes.push(m);
    }

    // trees: three shapes, each at three levels of detail
    const levels = [[], [], []];
    if (cell.trees.length) {
      // which shape each tree is: tall ones are plane trees and poplars, the rest round crowns
      const byShape = Array.from({ length: kit.count }, () => []);
      for (const i of cell.trees) {
        const size = data.trees[i + 2];
        const r = rnd(i, 7);
        byShape[size === 2 ? (r < 0.3 ? 2 : 0) : size === 1 ? (r < 0.4 ? 0 : 1) : 1].push(i);
      }
      byShape.forEach((list, shape) => {
        if (!list.length) return;
        const lods = kit.shapes[shape].map((g) => new InstancedMesh(g, kit.material, list.length));
        list.forEach((i, k) => {
          const size = data.trees[i + 2];
          const height = shape === 2 ? 14 + rnd(i, 1) * 7 : [5.6, 8.6, 12][size] + rnd(i, 1) * [2.2, 3, 4.5][size];
          const girth = height * (0.9 + rnd(i, 2) * 0.26);
          quat.setFromAxisAngle(up, rnd(i, 3) * Math.PI * 2);
          mtx.compose(pos.set(data.trees[i], 0, data.trees[i + 1]), quat, scl.set(girth, height, girth));
          // each tree its own green, close to white so the limewash stays white
          const v = 0.8 + rnd(i, 4) * 0.22;
          tint.setRGB(v * (0.95 + rnd(i, 5) * 0.12), v, v * (0.9 + rnd(i, 6) * 0.12));
          for (const m of lods) {
            m.setMatrixAt(k, mtx);
            m.setColorAt(k, tint);
          }
        });
        lods.forEach((m, level) => {
          m.instanceMatrix.needsUpdate = true;
          m.instanceColor.needsUpdate = true;
          m.computeBoundingSphere();
          m.matrixAutoUpdate = false;
          m.receiveShadow = level < 2;
          m.castShadow = level < 2;
          m.visible = level === 2;
          m.name = 'trees';
          meshes.push(m);
          levels[level].push(m);
        });
      });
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
      lamps.name = 'lamps';
      meshes.push(lamps);
    }
    for (const m of meshes) {
      m.updateMatrix();
      group.add(m);
    }
    cell.built = { meshes, levels, level: 2 };
    stats.built++;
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
  const mapSize = high ? 4096 : 2048;
  const shadowReach = 105; // metres from the middle of the shadowed square to its edge
  sun.shadow.mapSize.set(mapSize, mapSize);
  Object.assign(sun.shadow.camera, { left: -shadowReach, right: shadowReach, top: shadowReach, bottom: -shadowReach, near: 60, far: 640 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.07;
  sun.shadow.radius = 2.4;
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
      const want = [];
      for (const cell of cells.values()) {
        const d = reach(cell, eye.x, eye.z);
        if (!cell.built) {
          if (d < BUILD) want.push([d, cell]);
          continue;
        }
        if (d > DROP) {
          dropCell(cell);
          continue;
        }
        const built = cell.built;
        const level = d < (built.level === 0 ? 120 : 100) ? 0 : d < (built.level <= 1 ? 560 : 520) ? 1 : 2;
        if (level === built.level) continue;
        built.level = level;
        for (let i = 0; i < 3; i++) for (const m of built.levels[i]) m.visible = i === level;
      }
      if (want.length) {
        want.sort((p, q) => p[0] - q[0]);
        for (let i = 0; i < Math.min(budget, want.length); i++) buildCell(want[i][1]);
      }
      return want.length; // squares still waiting
    },
    dispose() {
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
