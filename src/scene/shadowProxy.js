// Shadow casters merged: each part of a model that moves as one (a car's body, an axle, a turning
// wheel) sends one draw into the shadow map instead of one per piece. A race frame drew 559
// meshes into the sun's shadow map, 460 of them the pieces of the cars (a full car model has
// some 250); each piece is a draw call, and the calls, not the triangles, were the cost.
//
// The shadow is the same: the merged copy holds the same triangles in the same place, and the
// shadow map draws every caster with one depth material whose only inputs are the material's side
// (or shadow side), an alpha cut-out, a displacement and clipping planes. Pieces are merged only
// with others of the same side, and pieces with a cut-out, a displacement or clipping keep their
// own draw. The merged copies live on their own layer, which the sun's shadow camera sees and the
// cameras that draw the picture do not.
import { BufferAttribute, BufferGeometry, Matrix4, Mesh, MeshBasicMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** The layer of shadow-only stand-ins (the city's are on it too: city.js SHADOW_LAYER). */
export const SHADOW_ONLY = 2;

const _inv = new Matrix4();
const _rel = new Matrix4();

/** A material whose shadow is plain depth: no cut-out, no displacement, no clipping. */
function plain(m) {
  if (!m || m.visible === false) return false;
  if (m.alphaTest > 0 && (m.map || m.alphaMap)) return false;
  if (m.alphaToCoverage) return false;
  if (m.displacementMap && m.displacementScale !== 0) return false;
  if (m.clippingPlanes?.length) return false;
  return true;
}

/** What decides the side drawn into the shadow map: an explicit shadow side, or the material's side. */
const sideKey = (m) => (m.shadowSide !== null && m.shadowSide !== undefined ? `s${m.shadowSide}` : `m${m.side}`);

/** The triangles of a mesh as plain float positions and a 32-bit index, in its own space. */
function positionsOf(geometry) {
  const pos = geometry.getAttribute('position');
  const out = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    out[i * 3] = pos.getX(i);
    out[i * 3 + 1] = pos.getY(i);
    out[i * 3 + 2] = pos.getZ(i);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(out, 3));
  const index = geometry.getIndex();
  const total = index ? index.count : pos.count;
  const start = Math.max(0, geometry.drawRange.start);
  const end = Math.min(total, start + geometry.drawRange.count);
  const idx = new Uint32Array(Math.max(0, end - start));
  for (let k = start; k < end; k++) idx[k - start] = index ? index.getX(k) : k;
  g.setIndex(new BufferAttribute(idx, 1));
  return g;
}

/**
 * Merge the shadow casters under `root`, one stand-in per moving frame and side.
 * @param {import('three').Object3D} root
 * @param {Iterable<import('three').Object3D>} frames the parts that move on their own (each a
 *        descendant of root); a mesh belongs to the nearest one above it, else to root
 * @returns {{ proxies: Mesh[], merged: number, kept: number, restore: () => void }}
 */
export function bakeShadows(root, frames = []) {
  root.updateMatrixWorld(true);
  const frameSet = new Set(frames);
  const buckets = new Map(); // frame -> Map(sideKey -> { material, geometries })
  const taken = [];
  let kept = 0;
  root.traverse((o) => {
    if (!o.isMesh || !o.castShadow || !o.visible || o.userData.shadowProxy) return;
    if (o.isInstancedMesh || o.isSkinnedMesh || o.isBatchedMesh || o.morphTargetInfluences || o.customDepthMaterial) {
      kept++;
      return;
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const key = sideKey(mats[0]);
    if (!mats.every(plain) || !mats.every((m) => sideKey(m) === key)) {
      kept++;
      return;
    }
    let frame = o.parent;
    while (frame && frame !== root && !frameSet.has(frame)) frame = frame.parent;
    if (!frame) frame = root;
    const g = positionsOf(o.geometry);
    _rel.multiplyMatrices(_inv.copy(frame.matrixWorld).invert(), o.matrixWorld);
    g.applyMatrix4(_rel);
    let sides = buckets.get(frame);
    if (!sides) buckets.set(frame, (sides = new Map()));
    let b = sides.get(key);
    if (!b) sides.set(key, (b = { material: mats[0], geometries: [] }));
    b.geometries.push(g);
    taken.push(o);
  });
  const proxies = [];
  for (const [frame, sides] of buckets) {
    for (const { material, geometries } of sides.values()) {
      const merged = geometries.length === 1 ? geometries[0] : mergeGeometries(geometries, false);
      if (geometries.length > 1) for (const g of geometries) g.dispose();
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const m = new MeshBasicMaterial({ side: material.side });
      m.shadowSide = material.shadowSide ?? null;
      m.name = 'shadow-only';
      const proxy = new Mesh(merged, m);
      proxy.name = 'shadow-only';
      proxy.castShadow = true;
      proxy.receiveShadow = false;
      proxy.layers.set(SHADOW_ONLY);
      proxy.userData.shadowProxy = true;
      frame.add(proxy);
      proxies.push(proxy);
    }
  }
  for (const o of taken) o.castShadow = false;
  return {
    proxies,
    merged: taken.length,
    kept,
    restore() {
      for (const p of proxies) {
        p.removeFromParent();
        p.geometry.dispose();
        p.material.dispose();
      }
      for (const o of taken) o.castShadow = true;
      proxies.length = 0;
      taken.length = 0;
    },
  };
}

/** The frames of a CarRig that move on their own: the body (it rolls), each axle and wheel. */
export function carFrames(car) {
  const frames = [car.body];
  for (const w of car.wheels ?? []) frames.push(w.pivot, w.spinner);
  return frames;
}
