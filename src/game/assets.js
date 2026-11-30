// The race tracks' surfaces and props: CC0 textures and models from Poly Haven, converted by
// tools/game/fetch-assets.mjs into public/game/. Loaded once and shared by every track.
import { InstancedMesh, Matrix4, RepeatWrapping, SRGBColorSpace, TextureLoader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { assetUrl, withRetry } from '../assetUrl.js';

const loader = new TextureLoader();
const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const textures = new Map();
const models = new Map();

/**
 * A tiling surface: colour (sRGB), normal and roughness (or AO/rough/metal packed) maps.
 * @param {string} id the Poly Haven id
 * @param {{maps?: string[], anisotropy?: number}} [o]
 */
export async function surface(id, o = {}) {
  const maps = o.maps ?? ['diff', 'nor_gl', 'rough'];
  const out = {};
  await Promise.all(
    maps.map(async (m) => {
      const key = `${id}_${m}`;
      let t = textures.get(key);
      if (!t) {
        t = await withRetry(() => loader.loadAsync(assetUrl(`game/tex/${key}.webp`)));
        t.wrapS = t.wrapT = RepeatWrapping;
        t.anisotropy = o.anisotropy ?? 8;
        if (m === 'diff') t.colorSpace = SRGBColorSpace;
        textures.set(key, t);
      }
      out[m] = t;
    }),
  );
  return out;
}

/** A model, loaded once; returns its scene (do not add it to a scene: instance its meshes). */
export async function model(id) {
  let m = models.get(id);
  if (!m) {
    m = withRetry(() => gltf.loadAsync(assetUrl(`game/models/${id}.glb`))).then((g) => {
      g.scene.updateMatrixWorld(true);
      return g.scene;
    });
    models.set(id, m);
  }
  return m;
}

/** Lets a model go: its GPU resources freed, the next model(id) loads it afresh. */
export function forget(id, scene) {
  models.delete(id);
  scene?.traverse((n) => {
    if (!n.isMesh) return;
    n.geometry.dispose();
    for (const m of Array.isArray(n.material) ? n.material : [n.material]) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      m.dispose();
    }
  });
}

/**
 * Many copies of a model: one InstancedMesh per mesh of the model, each copy placed by a matrix.
 * @param {import('three').Object3D} scene the model
 * @param {Matrix4[]} placements
 * @param {{shadows?: boolean, receive?: boolean, tweak?: (mesh: import('three').Mesh) => void}} [o]
 */
export function instances(scene, placements, o = {}) {
  const out = [];
  const m = new Matrix4();
  scene.traverse((node) => {
    if (!node.isMesh) return;
    o.tweak?.(node);
    const im = new InstancedMesh(node.geometry, node.material, placements.length);
    placements.forEach((p, i) => im.setMatrixAt(i, m.multiplyMatrices(p, node.matrixWorld)));
    im.instanceMatrix.needsUpdate = true;
    im.castShadow = !!o.shadows;
    im.receiveShadow = o.receive ?? true;
    im.computeBoundingSphere();
    out.push(im);
  });
  return out;
}
