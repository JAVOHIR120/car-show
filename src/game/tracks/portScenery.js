// The Port's scenery, piece by piece: the sea and the quay wall, the container stacks, the city across
// the water; the ship, cranes, buildings, tanks, trucks and lights are models (portModels.js).
import {
  CanvasTexture,
  Color,
  CylinderGeometry,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  InstancedMesh,
  Vector2,
} from 'three';
import { surface } from '../assets.js';
import { QUAY_Z, WATER_Y } from './port.points.js';
import { Pools } from '../build.js';
import { Containers, LENGTH_40, LENGTH_20, WIDTH } from './containers.js';
import { portModels } from './portModels.js';
import { portLife } from './portLife.js';

let seed = 5;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** A tiling normal map of small wind waves: summed sines of random direction, as a canvas. */
function waveNormals(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size);
  const waves = [];
  let seed = 3;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 24; k++) {
    // whole numbers of periods across the tile, so it repeats without a seam
    const fx = Math.round((rnd() - 0.5) * 2 * (2 + k * 0.7));
    const fz = Math.round((rnd() - 0.5) * 2 * (2 + k * 0.7)) || 1;
    waves.push({ fx, fz, a: 1 / (1 + k * 0.35), p: rnd() * Math.PI * 2 });
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let dx = 0;
      let dz = 0;
      for (const w of waves) {
        const ph = ((x * w.fx + y * w.fz) / size) * Math.PI * 2 + w.p;
        const d = Math.cos(ph) * w.a;
        dx += d * w.fx;
        dz += d * w.fz;
      }
      const nx = -dx * 0.012;
      const nz = -dz * 0.012;
      const l = Math.hypot(nx, nz, 1);
      const k = (y * size + x) * 4;
      img.data[k] = Math.round((nx / l * 0.5 + 0.5) * 255);
      img.data[k + 1] = Math.round((nz / l * 0.5 + 0.5) * 255);
      img.data[k + 2] = Math.round((1 / l * 0.5 + 0.5) * 255);
      img.data[k + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

export async function buildPortScenery(ctx) {
  const { group, own, index } = ctx;
  const parts = [];

  // --- the sea ---------------------------------------------------------------------------------
  const normals = own(waveNormals());
  normals.repeat.set(420, 340);
  const normals2 = normals.clone();
  const water = new Mesh(
    own(new PlaneGeometry(3200, 2600)),
    own(
      new MeshStandardMaterial({
        color: new Color('#08161c'),
        roughness: 0.05,
        metalness: 0.0,
        normalMap: normals,
        normalScale: new Vector2(0.32, 0.32),
        envMapIntensity: 1.25,
      }),
    ),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, WATER_Y, QUAY_Z + 1300);
  water.receiveShadow = true;
  water.name = 'sea';
  group.add(water);
  own(normals2);

  // --- the quay wall: concrete down to the water, black rubber fenders, iron bollards ------------
  const concrete = await surface('concrete_floor_worn_001');
  const wallGeo = new PlaneGeometry(3200, -WATER_Y + 0.6);
  const wuv = wallGeo.attributes.uv;
  const wpos = wallGeo.attributes.position;
  for (let i = 0; i < wuv.count; i++) wuv.setXY(i, wpos.getX(i) / 4, wpos.getY(i) / 4);
  const wall = new Mesh(
    own(wallGeo),
    own(new MeshStandardMaterial({ map: concrete.diff, normalMap: concrete.nor_gl, roughnessMap: concrete.rough, color: new Color('#5c5a55') })),
  );
  wall.position.set(0, (WATER_Y - 0.6) / 2, QUAY_Z);
  wall.receiveShadow = true;
  group.add(wall);
  // the quay's edge: a capping beam painted yellow at the very edge
  const capGeo = own(new PlaneGeometry(3200, 0.5));
  capGeo.rotateX(-Math.PI / 2);
  const cap = new Mesh(capGeo, own(new MeshStandardMaterial({ color: '#b58f22', roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })));
  cap.position.set(0, 0.012, QUAY_Z - 0.25);
  group.add(cap);
  // fenders and bollards along the edge
  const fenderGeo = own(new CylinderGeometry(0.45, 0.45, 2.2, 14));
  const fenderMat = own(new MeshStandardMaterial({ color: '#141414', roughness: 0.85 }));
  const bollardGeo = own(new CylinderGeometry(0.22, 0.28, 0.75, 16));
  bollardGeo.translate(0, 0.375, 0);
  const bollardMat = own(new MeshStandardMaterial({ color: '#2a2d31', roughness: 0.5, metalness: 0.7 }));
  const F = [];
  const B = [];
  for (let x = -1580; x <= 1580; x += 16) {
    F.push(new Matrix4().makeRotationZ(Math.PI / 2).setPosition(x, -0.9, QUAY_Z + 0.45));
    B.push(new Matrix4().makeTranslation(x + 8, 0, QUAY_Z - 0.9));
  }
  for (const [geo, mat, list] of [
    [fenderGeo, fenderMat, F],
    [bollardGeo, bollardMat, B],
  ]) {
    const im = new InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = true;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    group.add(im);
  }
  // the sea's edge is a wall for the car too (the track's barriers stand before it anyway)
  index.addLine([-1600, QUAY_Z - 0.2, 1600, QUAY_Z - 0.2]);

  const pools = new Pools();

  // --- the ship, the quay cranes, the buildings, tanks, trucks, tugs: downloaded models -----------
  const built = await portModels(ctx, { pools });

  // --- containers --------------------------------------------------------------------------------
  const relief = await surface('container_side', { maps: ['nor_gl', 'arm'] });
  const boxes = new Containers(relief, own);
  const { clearance } = ctx;
  /** A footprint (centre, yaw, length) clear of the track by `margin` metres at its corners. */
  const clear = (x, z, yaw, len, margin = 2.2) => {
    const cx = Math.cos(yaw);
    const sz = Math.sin(yaw);
    for (const [a, b] of [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0]]) {
      const lx = (a * len) / 2;
      const lz = (b * WIDTH) / 2;
      if (clearance(x + lx * cx + lz * sz, z - lx * sz + lz * cx) < margin) return false;
    }
    return true;
  };
  /** A stack of `h` boxes. */
  const stack = (x, z, yaw, h, short = false) => {
    for (let k = 0; k < h; k++) boxes.add(x, z, yaw, k, short);
  };
  // the tank farm inside the last bend: kept free of boxes
  const tank = built.tank;
  const nearTank = (x, z) => Math.abs(x - tank.x) < tank.hx + 10 && Math.abs(z - tank.z) < tank.hz + 10;
  // the yard inside the circuit: blocks of 8 bays by 6 rows, stacks 1 to 4 high, lanes between
  for (const z0 of [158, 196, 234]) {
    for (let x0 = -392; x0 < 230; x0 += 8 * (LENGTH_40 + 0.45) + 16) {
      for (let bay = 0; bay < 8; bay++) {
        for (let row = 0; row < 6; row++) {
          const x = x0 + bay * (LENGTH_40 + 0.45) + LENGTH_40 / 2;
          const z = z0 + row * (WIDTH + 0.35);
          if (!clear(x, z, 0, LENGTH_40, 3) || nearTank(x, z)) continue;
          // the block's edges a little lower; now and then an empty slot
          const edgeRow = row === 0 || row === 5;
          const h = rnd() < 0.08 ? 0 : Math.min(4, 1 + Math.floor(rnd() * (edgeRow ? 3 : 4.4)));
          stack(x, z, 0, h);
        }
      }
    }
  }
  // the canyon: walls of boxes three and four high either side of the yard road (along Z)
  for (const side of [-1, 1]) {
    for (let z = -30; z < 250; z += LENGTH_40 + 0.6) {
      // follow the road's wiggle: find the nearest clear line to the road on this side
      for (let x = 340 + side * 10; Math.abs(x - 340) < 40; x += side * 0.5) {
        if (clear(x, z, Math.PI / 2, LENGTH_40, 2.0)) {
          const h = 3 + (rnd() < 0.55 ? 1 : 0);
          stack(x, z, Math.PI / 2, h);
          // a second row behind, lower
          if (clear(x + side * (WIDTH + 0.3), z, Math.PI / 2, LENGTH_40, 2.0)) stack(x + side * (WIDTH + 0.3), z, Math.PI / 2, 2 + Math.floor(rnd() * 2));
          break;
        }
      }
    }
  }
  // stacks of short boxes east of the hairpin and along the sweepers' south side
  for (let x = 370; x < 470; x += LENGTH_20 + 0.4) {
    for (let z = -160; z < 40; z += WIDTH + 0.3) {
      if (rnd() < 0.18 || !clear(x, z, 0, LENGTH_20, 3)) continue;
      stack(x, z, 0, 1 + Math.floor(rnd() * 3), true);
    }
  }
  // trucks, carriers, boards, fences, cones, beams, the office, the reflections
  parts.push(portLife(ctx, { pools, cranes: built.cranes.map((cr) => ({ ...cr, lamps: [] })) }));
  boxes.build(group);

  pools.build(group, own);

  let t = 0;
  return {
    update(dt) {
      t += dt;
      // the waves drift with the wind
      normals.offset.set(t * 0.004, t * 0.0025);
      for (const p of parts) p.update?.(dt);
    },
  };
}
