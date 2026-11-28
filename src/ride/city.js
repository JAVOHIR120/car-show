// Samarkand as a scene. The layout is the real one (OpenStreetMap: every building outline,
// every street, the parks and the water); this file gives it surfaces, light and trees.
//
// Ground is drawn in flat layers, one over the other, all in the plane y = 0: bare ground,
// green, water, squares, pavements, kerbs, asphalt, paint. Only the bare ground writes depth;
// the layers above it are ordered by renderOrder and pulled forward by polygon offset, and they
// all take their texture from world x,z, so where two strips of the same kind overlap (every
// junction) the overlap cannot be seen.
import {
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Fog,
  Group,
  IcosahedronGeometry,
  BoxGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  DoubleSide,
  PMREMGenerator,
  Quaternion,
  Vector3,
  Float32BufferAttribute,
} from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { assetUrl } from '../assetUrl.js';
import { clampHalfFloatPeaks } from '../scene/environment.js';
import { makeTextures } from './textures.js';
import { buildLandmarks } from './landmarks.js';
import { CityIndex } from './collision.js';
import { Batch, polygon, ribbon, dashes, disc, walls, offsets, ringCentre, ringArea, triFacing } from './geom.js';
import { BUILDING, ROAD, AREA, rnd } from './cityData.js';

const CELL = 320; // metres: buildings and trees are grouped in squares of this size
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
const ROOF_HIP = colors(['#8a4b39', '#6f6f72', '#93979b', '#7a5a48', '#5f6468', '#9a5a44']);
const ROOF_FLAT = colors(['#6b6a66', '#77746d', '#5f5e5b', '#857f73']);
const GARDEN_WALL = new Color('#d6cab3');
const CITY_WALL = new Color('#b89a6c');
const WHITE = new Color('#ffffff');
const ASPHALT_TINT = [new Color(0.84, 0.84, 0.85), new Color(0.86, 0.86, 0.87), new Color(0.93, 0.93, 0.93), WHITE, new Color(1, 0.98, 0.94)];
const GREEN = { [AREA.park]: new Color('#ffffff'), [AREA.wood]: new Color('#b9c79a'), [AREA.pitch]: new Color('#d8f0b0'), [AREA.grave]: new Color('#e6e0c0') };
const PAINT = new Color('#ecebe4');

/** A flat facet of a roof (3 or 4 corners), lit as one plane, facing up. */
function facet(batch, pts, col) {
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
  for (const p of pts) batch.v(p[0], p[1], p[2], nx, ny, nz, 0, 0, col);
  triFacing(batch, base, base + 1, base + 2, nx, ny, nz);
  if (pts.length === 4) triFacing(batch, base, base + 2, base + 3, nx, ny, nz);
}

/** Hipped roof over a four-cornered house: a ridge along the long side. */
function hipRoof(batch, ring, eaves, rise, col) {
  const P = [0, 1, 2, 3].map((i) => [ring[i * 2], ring[i * 2 + 1]]);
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
  const g = (p) => [p[0], eaves, p[1]];
  facet(batch, [g(A), g(B), R2, R1], col);
  facet(batch, [g(C), g(D), R1, R2], col);
  facet(batch, [g(D), g(A), R1], col);
  facet(batch, [g(B), g(C), R2], col);
}

/** One tree, one metre tall: a whitewashed trunk (as Samarkand paints them) and a leafy crown. */
function treeGeometry(near) {
  const parts = [];
  const trunk = new CylinderGeometry(0.02, 0.032, 0.5, near ? 7 : 4, 1, true).toNonIndexed();
  trunk.translate(0, 0.25, 0);
  trunk.deleteAttribute('uv');
  {
    const p = trunk.getAttribute('position');
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      const lime = p.getY(i) < 0.12;
      c.set(lime ? [0.86, 0.84, 0.78] : [0.11, 0.085, 0.06], i * 3);
    }
    trunk.setAttribute('color', new Float32BufferAttribute(c, 3));
  }
  parts.push(trunk);
  const blobs = near
    ? [[0, 0.68, 0, 0.3, 1], [0.14, 0.56, 0.07, 0.2, 1], [-0.12, 0.6, -0.11, 0.21, 1], [0.02, 0.5, -0.13, 0.17, 1]]
    : [[0, 0.64, 0, 0.31, 0]];
  for (const [bx, by, bz, r, detail] of blobs) {
    const g = new IcosahedronGeometry(r, detail);
    g.deleteAttribute('uv');
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      // the same lump for every copy of a corner, so the crown stays closed
      const k = 1 + (near ? 0.16 : 0) * Math.sin(x * 37.1 + y * 17.3 + z * 29.7);
      x *= k;
      y *= k * 1.12;
      z *= k;
      const l = Math.hypot(x, y, z) || 1;
      n.setXYZ(i, x / l, y / l, z / l);
      p.setXYZ(i, x + bx, y + by, z + bz);
      // darker underneath, lighter where the sun reaches
      const light = 0.62 + 0.55 * Math.max(0, (y + r) / (2 * r));
      c.set([0.085 * light, 0.17 * light, 0.035 * light], i * 3);
    }
    g.setAttribute('color', new Float32BufferAttribute(c, 3));
    parts.push(g);
  }
  const merged = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return merged;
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
 * @param {ReturnType<import('./cityData.js').loadCity> extends Promise<infer T> ? T : never} o.data
 * @param {'low'|'high'} o.quality
 * @param {(fraction:number)=>void} [o.onProgress]
 * @param {ReturnType<import('./scans.js').regionOf>[]} [o.regions] the blocks that real scans
 *        fill: nothing of the drawn city is built inside them, and the car stays outside
 */
export async function buildCity({ renderer, data, quality, onProgress, regions = [] }) {
  const high = quality === 'high';
  const anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), high ? 16 : 4);
  const T = makeTextures(anisotropy);
  const group = new Group();
  group.name = 'samarkand';
  const disposables = [];
  const own = (x) => (disposables.push(x), x);
  const index = new CityIndex(data.bounds);
  const stats = { triangles: 0, meshes: 0 };
  const add = (mesh) => {
    if (!mesh) return null;
    mesh.updateMatrix();
    group.add(mesh);
    own(mesh.geometry);
    stats.meshes++;
    return mesh;
  };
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

  const skyJob = loadSky(renderer, quality);

  // --- bare ground ---------------------------------------------------------------------------
  {
    // one sheet far past the map on every side, with a hole where each scan brings its own ground
    const m = 9000;
    const sheet = new Batch();
    polygon(
      sheet,
      new Float32Array([b.minX - m, b.minZ - m, b.maxX + m, b.minZ - m, b.maxX + m, b.maxZ + m, b.minX - m, b.maxZ + m]),
      regions.map((r) => r.ring),
      0,
      12,
    );
    const mat = own(new MeshStandardMaterial({ map: T.ground, roughness: 0.96 }));
    add(sheet.mesh(mat, { name: 'ground' }));
    // the rim of a scan: a low kerb between its ground and the city's
    if (regions.length) {
      const kerb = new Batch();
      for (const r of regions) {
        const n = r.ring.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          const ax = r.ring[i * 2];
          const az = r.ring[i * 2 + 1];
          const bx = r.ring[j * 2];
          const bz = r.ring[j * 2 + 1];
          const len = Math.hypot(bx - ax, bz - az) || 1;
          const ha = r.heights[i];
          const hb = r.heights[j];
          const base = kerb.vertexCount;
          kerb.v(ax, Math.min(0, ha) - 0.25, az, 0, 1, 0, 0, 0);
          kerb.v(bx, Math.min(0, hb) - 0.25, bz, 0, 1, 0, len / 2, 0);
          kerb.v(bx, Math.max(0, hb) + 0.12, bz, 0, 1, 0, len / 2, 1);
          kerb.v(ax, Math.max(0, ha) + 0.12, az, 0, 1, 0, 0, 1);
          kerb.quad(base, base + 1, base + 2, base + 3);
        }
        index.addFence(r.ring);
      }
      add(kerb.mesh(own(new MeshStandardMaterial({ color: '#a39b8d', roughness: 0.9, side: DoubleSide })), { cast: false, name: 'scan:kerb' }));
    }
  }
  const layer = (order, params) =>
    own(new MeshStandardMaterial({ roughness: 0.93, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -order, polygonOffsetUnits: -order * 2, ...params }));
  const L = {
    green: { batch: new Batch(true), mat: layer(1, { map: T.grass, vertexColors: true, roughness: 0.97 }), order: 1 },
    water: { batch: new Batch(), mat: layer(2, { color: '#3c6c78', roughness: 0.07 }), order: 2 },
    plaza: { batch: new Batch(), mat: layer(3, { map: T.plaza, roughness: 0.85 }), order: 3 },
    paving: { batch: new Batch(), mat: layer(4, { map: T.paving, roughness: 0.9 }), order: 4 },
    kerb: { batch: new Batch(), mat: layer(5, { color: '#b9b5ab', roughness: 0.82 }), order: 5 },
    asphalt: { batch: new Batch(true), mat: layer(6, { map: T.asphalt, vertexColors: true, roughness: 0.92 }), order: 6 },
    paint: { batch: new Batch(true), mat: layer(7, { vertexColors: true, roughness: 0.62 }), order: 7 },
  };

  // --- green, water, squares -----------------------------------------------------------------
  for (const a of data.areas) {
    if (a.ring.length < 6 || ringInScan(a.ring)) continue;
    if (a.kind === AREA.water) polygon(L.water.batch, a.ring, [], 0, 1);
    else if (a.kind === AREA.plaza) polygon(L.plaza.batch, a.ring, [], 0, 4);
    else if (a.kind === AREA.parking) polygon(L.asphalt.batch, a.ring, [], 0, 6, ASPHALT_TINT[4]);
    else polygon(L.green.batch, a.ring, [], 0, 5, GREEN[a.kind] ?? WHITE);
  }
  for (const s of data.streams) ribbon(L.water.batch, s.pts, s.width / 2, 0, 1);
  onProgress?.(0.08);
  await tick();

  // --- streets -------------------------------------------------------------------------------
  // Where ways meet: what ends there, so a joint gets one disc and paint stops short of it.
  const nodes = new Map();
  const nodeKey = (x, z) => `${Math.round(x * 4)}|${Math.round(z * 4)}`;
  for (const r of data.roads) {
    const p = r.pts;
    const n = p.length / 2;
    for (const [i, j] of [[0, 1], [n - 1, n - 2]]) {
      const key = nodeKey(p[i * 2], p[i * 2 + 1]);
      let node = nodes.get(key);
      if (!node) nodes.set(key, (node = { x: p[i * 2], z: p[i * 2 + 1], ends: [], road: 0, walk: 0, foot: 0, plaza: 0 }));
      const dx = p[j * 2] - p[i * 2];
      const dz = p[j * 2 + 1] - p[i * 2 + 1];
      const l = Math.hypot(dx, dz) || 1;
      node.ends.push([dx / l, dz / l]);
      const half = r.width / 2;
      if (r.kind <= ROAD.service) node.road = Math.max(node.road, half);
      if (r.kind <= ROAD.tertiary) node.walk = Math.max(node.walk, half + 2.6);
      if (r.kind === ROAD.pedestrian) node.plaza = Math.max(node.plaza, half);
      if (r.kind >= ROAD.footway) node.foot = Math.max(node.foot, half);
    }
  }
  const straight = (node) => node.ends.length === 2 && node.ends[0][0] * node.ends[1][0] + node.ends[0][1] * node.ends[1][1] < -0.96;
  for (const node of nodes.values()) {
    if (straight(node) || inScan(node.x, node.z)) continue;
    if (node.walk) disc(L.paving.batch, node.x, node.z, node.walk, 0, 2);
    if (node.road) disc(L.asphalt.batch, node.x, node.z, node.road, 0, 6, ASPHALT_TINT[3], 14);
    if (node.plaza) disc(L.plaza.batch, node.x, node.z, node.plaza, 0, 4);
    if (node.foot && !node.road) disc(L.paving.batch, node.x, node.z, node.foot, 0, 2, undefined, 8);
  }
  for (const r of data.roads) {
    const half = r.width / 2;
    const p = r.pts;
    const n = p.length / 2;
    index.addRoad(r);
    if (r.kind <= ROAD.service) {
      if (r.kind <= ROAD.tertiary) ribbon(L.paving.batch, p, half + 2.6, 0, 2);
      if (r.kind <= ROAD.residential) ribbon(L.kerb.batch, p, half + 0.3, 0, 1);
      ribbon(L.asphalt.batch, p, half, 0, 6, ASPHALT_TINT[r.kind]);
    } else {
      // paths: only the stretches outside the scans (inside, the scan shows the real ones)
      const batch = r.kind === ROAD.pedestrian ? L.plaza.batch : L.paving.batch;
      const tile = r.kind === ROAD.pedestrian ? 4 : 2;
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
      dashes(L.paint.batch, p, 0.07, 0, PAINT, { dash: 3, gap: 4.5, from, to });
    } else if (r.oneway) {
      dashes(L.paint.batch, p, 0.07, 0, PAINT, { dash: 3, gap: 6, from, to });
      if (half > 5.4) for (const s of [-1, 1]) dashes(L.paint.batch, p, 0.07, 0, PAINT, { shift: (s * half) / 2.6, dash: 3, gap: 6, from, to });
    } else {
      for (const s of [-0.17, 0.17]) ribbon(L.paint.batch, p, 0.06, 0, 1, PAINT, { shift: s, from, to });
      if (half > 5.4) for (const s of [-1, 1]) dashes(L.paint.batch, p, 0.07, 0, PAINT, { shift: (s * half) / 2, dash: 3, gap: 6, from, to });
    }
  }
  // zebra crossings, where the map has them
  for (let i = 0; i < data.crossings.length; i += 4) {
    const x = data.crossings[i];
    const z = data.crossings[i + 1];
    const a = data.crossings[i + 2];
    const half = data.crossings[i + 3] / 2;
    if (inScan(x, z)) continue;
    const ux = Math.cos(a);
    const uz = Math.sin(a);
    for (let s = -half + 0.6; s <= half - 0.6; s += 1.0) {
      const cx = x - uz * s;
      const cz = z + ux * s;
      const base = L.paint.batch.vertexCount;
      for (const [al, ac] of [[-1.6, -0.25], [-1.6, 0.25], [1.6, 0.25], [1.6, -0.25]]) {
        L.paint.batch.v(cx + ux * al - uz * ac, 0, cz + uz * al + ux * ac, 0, 1, 0, 0, 0, PAINT);
      }
      L.paint.batch.triUp(base, base + 1, base + 2);
      L.paint.batch.triUp(base, base + 2, base + 3);
    }
  }
  for (const [name, l] of Object.entries(L)) {
    const m = add(l.batch.mesh(l.mat, { order: l.order, name: `ground:${name}` }));
    if (m) stats.triangles += l.batch.triangles;
  }
  onProgress?.(0.3);
  await tick();

  // --- buildings -----------------------------------------------------------------------------
  const cells = new Map();
  const cellAt = (x, z) => {
    const ix = Math.floor((x - b.minX) / CELL);
    const iz = Math.floor((z - b.minZ) / CELL);
    const key = ix + iz * 1000;
    let c = cells.get(key);
    if (!c) {
      c = { cx: b.minX + (ix + 0.5) * CELL, cz: b.minZ + (iz + 0.5) * CELL, house: new Batch(true), block: new Batch(true), roof: new Batch(true), trees: [] };
      cells.set(key, c);
    }
    return c;
  };
  let done = 0;
  for (const bd of data.buildings) {
    const [cx, cz] = ringCentre(bd.outer);
    if (inScan(cx, cz)) continue; // the scan has the real one, and the car cannot get there
    index.addRing(bd.outer);
    for (const h of bd.holes) index.addRing(h);
    if (bd.hasParts || bd.kind === BUILDING.historic) continue;
    const cell = cellAt(cx, cz);
    const homely = bd.kind === BUILDING.house || bd.kind === BUILDING.shed;
    const palette = WALL[['house', 'block', 'civic', 'historic', 'shed', 'church'][bd.kind]] ?? WALL.house;
    const col = palette[Math.floor(rnd(bd.seed, 1) * palette.length)];
    const four = bd.outer.length === 8 && !bd.holes.length;
    const hip = homely && four && bd.h < 8.5 && Math.abs(ringArea(bd.outer)) < 420 && rnd(bd.seed, 2) < 0.78;
    const rise = hip ? 0.9 + rnd(bd.seed, 3) * 0.7 : 0;
    const eaves = bd.h - rise;
    const batch = homely ? cell.house : cell.block;
    const opt = { bay: homely ? 3.6 : 3.3, storey: 3.1, col };
    walls(batch, bd.outer, 0, eaves, opt);
    for (const h of bd.holes) walls(batch, h, 0, eaves, { ...opt, solidInside: false });
    if (hip) hipRoof(cell.roof, bd.outer, eaves, rise, ROOF_HIP[Math.floor(rnd(bd.seed, 4) * ROOF_HIP.length)]);
    else polygon(cell.roof, bd.outer, bd.holes, bd.h, 1, ROOF_FLAT[Math.floor(rnd(bd.seed, 5) * ROOF_FLAT.length)]);
    if (++done % 1500 === 0) {
      onProgress?.(0.3 + 0.35 * (done / data.buildings.length));
      await tick();
    }
  }
  // garden and city walls
  for (const w of data.walls) {
    if (w.kind === 2 || w.pts.length < 4 || inScan(w.pts[0], w.pts[1])) continue; // fences are not drawn
    index.addLine(w.pts);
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
    const cell = cellAt(w.pts[0], w.pts[1]);
    const col = w.kind === 1 ? CITY_WALL : GARDEN_WALL;
    walls(cell.roof, ring, 0, w.h, { metric: 2, col });
    polygon(cell.roof, ring, [], w.h, 1, col);
  }
  for (const p of data.parts) if (!ringInScan(p.outer)) index.addRing(p.outer);
  onProgress?.(0.68);
  await tick();

  const wallMat = (t) => own(new MeshStandardMaterial({ map: t.map, roughnessMap: t.rough, roughness: 1, vertexColors: true }));
  const houseMat = wallMat(T.house);
  const blockMat = wallMat(T.block);
  const roofMat = own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.74 }));

  // --- trees and lamps -----------------------------------------------------------------------
  for (let i = 0; i < data.trees.length; i += 3) {
    const x = data.trees[i];
    const z = data.trees[i + 1];
    if (inScan(x, z)) continue;
    cellAt(x, z).trees.push(x, z, data.trees[i + 2], i);
    index.addCircle(x, z, 0.3);
  }
  const treeNear = own(treeGeometry(true));
  const treeFar = own(treeGeometry(false));
  const treeMat = own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.94 }));
  const lod = [];
  const mtx = new Matrix4();
  const quat = new Quaternion();
  const pos = new Vector3();
  const scl = new Vector3();
  const up = new Vector3(0, 1, 0);
  const tint = new Color();
  for (const cell of cells.values()) {
    for (const [key, mat] of [['house', houseMat], ['block', blockMat], ['roof', roofMat]]) {
      const m = add(cell[key].mesh(mat, { cast: true, name: `cell:${key}` }));
      if (m) stats.triangles += cell[key].triangles;
    }
    const count = cell.trees.length / 4;
    if (!count) continue;
    const near = new InstancedMesh(treeNear, treeMat, count);
    const far = new InstancedMesh(treeFar, treeMat, count);
    for (let k = 0; k < count; k++) {
      const x = cell.trees[k * 4];
      const z = cell.trees[k * 4 + 1];
      const size = cell.trees[k * 4 + 2];
      const seed = cell.trees[k * 4 + 3];
      const height = [5.6, 8.6, 12.6][size] + rnd(seed, 1) * [2, 3, 4.2][size];
      const girth = height * (0.86 + rnd(seed, 2) * 0.3);
      quat.setFromAxisAngle(up, rnd(seed, 3) * Math.PI * 2);
      mtx.compose(pos.set(x, 0, z), quat, scl.set(girth, height, girth));
      near.setMatrixAt(k, mtx);
      far.setMatrixAt(k, mtx);
      // each tree its own green, close to white so the limewash stays white
      const v = 0.82 + rnd(seed, 4) * 0.3;
      tint.setRGB(v * (0.94 + rnd(seed, 5) * 0.14), v, v * (0.9 + rnd(seed, 6) * 0.12));
      near.setColorAt(k, tint);
      far.setColorAt(k, tint);
    }
    for (const m of [near, far]) {
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
      m.computeBoundingSphere();
      m.matrixAutoUpdate = false;
      m.receiveShadow = true;
      group.add(m);
      stats.meshes++;
    }
    near.castShadow = true;
    far.visible = false;
    lod.push({ cx: cell.cx, cz: cell.cz, near, far, isNear: true });
  }
  {
    const all = data.lamps.length / 3;
    const spots = [];
    for (let k = 0; k < all; k++) if (!inScan(data.lamps[k * 3], data.lamps[k * 3 + 1])) spots.push(k);
    const n = spots.length;
    if (n) {
      const lamps = new InstancedMesh(own(lampGeometry()), own(new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 })), n);
      for (let i = 0; i < n; i++) {
        const k = spots[i];
        const x = data.lamps[k * 3];
        const z = data.lamps[k * 3 + 1];
        quat.setFromAxisAngle(up, data.lamps[k * 3 + 2]);
        mtx.compose(pos.set(x, 0, z), quat, scl.set(1, 1, 1));
        lamps.setMatrixAt(i, mtx);
        index.addCircle(x, z, 0.16);
      }
      lamps.instanceMatrix.needsUpdate = true;
      lamps.computeBoundingSphere();
      lamps.matrixAutoUpdate = false;
      lamps.castShadow = true;
      lamps.name = 'lamps';
      group.add(lamps);
      stats.meshes++;
    }
  }
  onProgress?.(0.82);
  await tick();

  // --- monuments ----------------------------------------------------------------------------
  const marks = buildLandmarks(data, T, ringInScan, inScan);
  for (const m of marks.meshes) add(m);
  for (const m of marks.materials) own(m);
  stats.triangles += marks.triangles;
  onProgress?.(0.92);
  await tick();

  // --- light ---------------------------------------------------------------------------------
  const sky = await skyJob;
  const sun = new DirectionalLight('#fff1dc', 8.5);
  sun.castShadow = true;
  const mapSize = high ? 4096 : 2048;
  const reach = 105; // metres from the middle of the shadowed square to its edge
  sun.shadow.mapSize.set(mapSize, mapSize);
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 60, far: 640 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.07;
  sun.shadow.radius = 2.4;
  group.add(sun, sun.target);
  // light space: two directions across the sun's rays, to move the shadowed square in whole texels
  const lightRight = new Vector3().crossVectors(up, SUN_DIR).normalize();
  const lightUp = new Vector3().crossVectors(SUN_DIR, lightRight).normalize();
  const texel = (reach * 2) / mapSize;
  const snapped = new Vector3();

  const fog = new Fog(HORIZON.clone(), 260, 2300);

  onProgress?.(1);
  return {
    group,
    index,
    sun,
    fog,
    sky,
    stats,
    reach,
    /**
     * Each frame: keep the shadowed square around `focus`, and show nearby trees in full.
     * @param {Vector3} focus the point the picture is about (a little ahead of the car)
     * @param {Vector3} eye the camera
     */
    update(focus, eye) {
      const a = Math.round(focus.dot(lightRight) / texel) * texel;
      const c = Math.round(focus.dot(lightUp) / texel) * texel;
      snapped.copy(lightRight).multiplyScalar(a).addScaledVector(lightUp, c).addScaledVector(SUN_DIR, focus.dot(SUN_DIR));
      sun.target.position.copy(snapped);
      sun.position.copy(snapped).addScaledVector(SUN_DIR, 330);
      sun.target.updateMatrixWorld();
      sun.updateMatrixWorld();
      for (const l of lod) {
        const d = Math.hypot(l.cx - eye.x, l.cz - eye.z);
        const near = l.isNear ? d < 430 : d < 390;
        if (near === l.isNear) continue;
        l.isNear = near;
        l.near.visible = near;
        l.far.visible = !near;
      }
    },
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d.dispose?.();
      for (const t of Object.values(T)) (t.map ?? t).dispose?.(), t.rough?.dispose?.();
      sky.dispose();
      sun.dispose();
    },
  };
}
