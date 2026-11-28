// Photo-scanned surfaces (Poly Haven, CC0), lightened for the web by tools (see CREDITS.md):
// asphalt, pavers, square stone, sandy ground, grass, plaster, yellow brick, profiled roof sheet.
// Each is one repeating tile.
import { NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader } from 'three';
import { assetUrl, withRetry } from '../assetUrl.js';

const FILES = {
  asphalt: { map: 'asphalt_d', normalMap: 'asphalt_n' },
  lane: { map: 'lane_d', normalMap: 'lane_n' },
  pavers: { map: 'pavers_d', normalMap: 'pavers_n' },
  plaza: { map: 'plaza_d', normalMap: 'plaza_n' },
  ground: { map: 'ground_d', normalMap: 'ground_n' },
  grass: { map: 'grass_d' },
  wall: { map: 'wall_d', normalMap: 'wall_n' },
  brick: { map: 'brick_d', normalMap: 'brick_n' },
  // profiled steel, grey: every roof takes its own paint as a vertex colour
  roof: { map: 'metal_d', normalMap: 'metal_n' },
};

/** @returns {Promise<Record<string, {map: import('three').Texture, normalMap?: import('three').Texture}>>} */
export async function loadSurfaces(anisotropy = 8) {
  const loader = new TextureLoader();
  const out = {};
  const jobs = [];
  for (const [name, maps] of Object.entries(FILES)) {
    out[name] = {};
    for (const [slot, file] of Object.entries(maps)) {
      jobs.push(
        withRetry(() => loader.loadAsync(assetUrl(`city/tex/${file}.webp`))).then((t) => {
          t.wrapS = t.wrapT = RepeatWrapping;
          t.anisotropy = anisotropy;
          t.colorSpace = slot === 'map' ? SRGBColorSpace : NoColorSpace;
          out[name][slot] = t;
        }),
      );
    }
  }
  await Promise.all(jobs);
  return out;
}

export function disposeSurfaces(surfaces) {
  for (const maps of Object.values(surfaces)) for (const t of Object.values(maps)) t.dispose();
}
