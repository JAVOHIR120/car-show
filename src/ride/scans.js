// Real monuments: photogrammetry by Global Digital Heritage (CC BY-NC), made from thousands of
// drone photographs and lightened for the web (see CREDITS.md). Each scan is set on the map by
// a transform fitted to the mapped minarets and domes of the same buildings (dev: fitScan), and
// only the part inside its own block is kept (dev: scanRegion), so the streets around it stay
// the map's own level roads.
//
// A scan's file in ./scans/<id>.json:
//   scale, turn, x, y, z   metres per model unit, turn about the vertical, position
//   pivot, tiltX, tiltZ    the real ground slopes a little; the scan is tipped level about pivot
//   lift                   and raised until its rim sits at the city's ground
//   ring, heights          the outline that is kept (world x,z) and the rim's height at each corner
import { Group, MeshBasicMaterial, MeshStandardMaterial } from 'three';
import { assetUrl, withRetry } from '../assetUrl.js';
import registan from './scans/registan.json';
import bibixonim from './scans/bibixonim.json';
import gurAmir from './scans/gur-amir.json';

/** Every scan there is a file for; one still being fitted is marked `draft` and stays out of the city. */
export const ALL_SCANS = [registan, bibixonim, gurAmir];
export const SCANS = ALL_SCANS.filter((s) => !s.draft);

/** Fast "is this point inside the outline": the outline drawn once on a one-metre grid. */
export function regionOf(scan) {
  const ring = scan.ring;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of ring) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const W = Math.ceil(maxX - minX) + 1;
  const H = Math.ceil(maxZ - minZ) + 1;
  const grid = new Uint8Array(W * H);
  const n = ring.length;
  for (let iz = 0; iz < H; iz++) {
    const z = minZ + iz + 0.5;
    const cuts = [];
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[j];
      if (az > z !== bz > z) cuts.push(ax + ((z - az) * (bx - ax)) / (bz - az));
    }
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      const from = Math.max(0, Math.ceil(cuts[k] - minX - 0.5));
      const to = Math.min(W - 1, Math.floor(cuts[k + 1] - minX - 0.5));
      for (let ix = from; ix <= to; ix++) grid[ix + iz * W] = 1;
    }
  }
  const flat = new Float32Array(n * 2);
  ring.forEach(([x, z], i) => {
    flat[i * 2] = x;
    flat[i * 2 + 1] = z;
  });
  return {
    id: scan.id,
    ring: flat,
    heights: scan.heights,
    bounds: { minX, maxX, minZ, maxZ },
    has(x, z) {
      const ix = Math.floor(x - minX);
      const iz = Math.floor(z - minZ);
      return ix >= 0 && iz >= 0 && ix < W && iz < H && grid[ix + iz * W] === 1;
    },
  };
}

/**
 * @param {import('three/addons/loaders/GLTFLoader.js').GLTFLoader} loader
 * @param {object} scan an entry of SCANS
 * @param {{lit?: boolean, crop?: boolean, tone?: number}} [o]
 *   lit:  take the scene's sun and shadows on top of the light the photographs already hold
 *   crop: drop what lies outside the kept outline
 *   tone: brightness of the photographs against the rest of the picture
 */
export async function loadScan(loader, scan, { lit = false, crop = true, tone = 1 } = {}) {
  const gltf = await withRetry(() => loader.loadAsync(assetUrl(scan.url)));
  const root = new Group();
  root.name = `scan:${scan.id}`;
  const inner = new Group();
  inner.add(gltf.scene);
  root.add(inner);
  place(root, scan);
  const region = crop && scan.ring ? regionOf(scan) : null;
  const materials = [];
  const geometries = [];
  let kept = 0;
  let total = 0;
  inner.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    geometries.push(g);
    if (region && g.index) {
      // keep the triangles whose middle lies inside the outline
      const pos = g.getAttribute('position');
      const idx = g.index;
      const e = o.matrixWorld.elements;
      const wx = (i) => e[0] * pos.getX(i) + e[4] * pos.getY(i) + e[8] * pos.getZ(i) + e[12];
      const wz = (i) => e[2] * pos.getX(i) + e[6] * pos.getY(i) + e[10] * pos.getZ(i) + e[14];
      const keep = new (idx.array.constructor)(idx.count);
      let n = 0;
      for (let t = 0; t < idx.count; t += 3) {
        const a = idx.getX(t);
        const b = idx.getX(t + 1);
        const c = idx.getX(t + 2);
        if (region.has((wx(a) + wx(b) + wx(c)) / 3, (wz(a) + wz(b) + wz(c)) / 3)) {
          keep[n++] = a;
          keep[n++] = b;
          keep[n++] = c;
        }
      }
      total += idx.count / 3;
      kept += n / 3;
      g.setIndex(Array.from(keep.subarray(0, n)));
      g.computeBoundingSphere();
      g.computeBoundingBox();
    }
    const map = o.material.map;
    if (map) map.anisotropy = 8;
    if (lit) {
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      o.material = new MeshStandardMaterial({ map, roughness: 0.95, metalness: 0 });
      o.material.color.setScalar(tone);
    } else {
      // the photographs as they were taken: their light is the real sun of that day
      o.material = new MeshBasicMaterial({ map });
      o.material.color.setScalar(tone);
    }
    materials.push(o.material);
    o.castShadow = false; // the shadows are in the photographs already
    o.receiveShadow = lit;
    o.frustumCulled = true;
  });
  return { root, materials, geometries, region, kept, total };
}

/** Outer group: tipped level about the pivot and lifted. Inner group: scaled, turned, moved. */
export function place(root, scan) {
  const inner = root.children[0] ?? root;
  const [px, pz] = scan.pivot ?? [0, 0];
  inner.scale.setScalar(scan.scale);
  inner.rotation.y = scan.turn;
  inner.position.set(scan.x - px, scan.y, scan.z - pz);
  if (inner !== root) {
    root.position.set(px, scan.lift ?? 0, pz);
    root.rotation.x = scan.tiltX ?? 0;
    root.rotation.z = scan.tiltZ ?? 0;
  }
  root.updateMatrixWorld(true);
}
