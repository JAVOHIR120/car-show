// The Port's ship, cranes, buildings, tanks, trucks, tugs and light towers: downloaded models (their
// authors and licences in CREDITS.md), each scaled to its real size and placed. Sizes were judged in
// tools/game/viewer.html against a 1.8 m figure and a car, and against the type's known dimensions.
import { Box3, BoxGeometry, Color, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { model, instances, forget } from '../assets.js';
import { QUAY_Z, WATER_Y } from './port.points.js';

const UP = new Vector3(0, 1, 0);
// where the road light's head hangs, from its foot: 5 m out along its arm, 9.9 m up
const HEAD = { y: 9.75, z: 5.0 };

/**
 * Each model: its factor to metres, parts to leave out, and whether it stands on its lowest point
 * (buildings, vehicles) or on its own origin (boats float on theirs, the cranes stand on their feet).
 */
const KIT = {
  // a post-Panamax box ship, 292 m long, 41 m in the beam, the bridge 54 m above her keel
  container_ship: { scale: 3.2, shadows: true },
  // a level-luffing quay crane on its portal, 42 m to the boom's head; its patch of yard is not ours
  port_crane_sokol: { scale: 1, drop: ['Decor_Decor'], origin: true, shadows: true },
  // a row of brick warehouses under a sawtooth roof, 81 x 36 m, 14 m to the ridges
  warehouses: { scale: 0.33, shadows: true },
  // a two-storey brick works with an arched gate; the billboard on its roof left off
  brick_works: { scale: 1.5, drop: ['Object007'], shadows: true },
  // a four-storey brick block, 20 m square
  brick_block: { scale: 6, shadows: true },
  // a concrete garage with a roller door
  small_warehouse: { scale: 1.25, shadows: true },
  // a storage tank, two spheres and their pipes
  storage_tanks: { scale: 1.4, shadows: true },
  // a tractor and a 13.6 m box trailer, 16.5 m long, cab toward -Z
  container_truck: { scale: 0.32 },
  // a rail-mounted yard gantry, 24 m tall, with a cantilever over the lane
  rtg_crane: { scale: 2.6, shadows: true },
  // a 32 m harbour tug, floating on its own waterline (its origin)
  tugboat: { scale: 1, origin: true },
  // a generator trailer with a mast of four floodlights, facing +Z
  light_tower: { scale: 2 },
  // a 10 m road light, its arm reaching 5 m toward +Z; it stands on its origin
  street_light: { scale: 1, origin: true, crease: true },
  // a 27 m floodlight mast, fifteen lamps facing +X (modelled in centimetres)
  stadium_light: { scale: 0.01, crease: true, shadows: true, glow: 'Material.004' },
  // a cluster of towers at night, their windows lit, 200 x 170 m and 80 m high as modelled; seen
  // across the bay, dark against the afterglow (no haze on them: it greys them out)
  night_skyline: { scale: 2.4, nofog: true },
};

/** A model ready to place: loaded, trimmed, measured. */
async function kit(id) {
  const k = { id, ...KIT[id] };
  k.scene = await model(id);
  if (k.drop && !k.trimmed) {
    const gone = [];
    k.scene.traverse((n) => k.drop.some((d) => n.name.includes(d)) && gone.push(n));
    gone.forEach((n) => n.removeFromParent());
    k.trimmed = true;
  }
  k.scene.updateMatrixWorld(true);
  k.box = new Box3().setFromObject(k.scene);
  return k;
}

/**
 * Where a copy goes: its footprint's centre (or its origin) at (x, z), turned by yaw, on the ground
 * at y (or with its origin at y). s scales it further.
 */
function at(k, x, z, yaw = 0, { y = 0, s = 1 } = {}) {
  const sc = k.scale * s;
  const c = k.box.getCenter(new Vector3());
  const shift = k.origin ? new Matrix4() : new Matrix4().makeTranslation(-c.x, -k.box.min.y, -c.z);
  return new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromAxisAngle(UP, yaw), new Vector3(sc, sc, sc)).multiply(shift);
}

/** The footprint's half sizes (x, z) once scaled, before turning. */
function half(k, s = 1) {
  const size = k.box.getSize(new Vector3()).multiplyScalar(k.scale * s * 0.5);
  return [size.x, size.z];
}

/**
 * Builds it all into ctx.group.
 * @param {object} ctx the scenery context (group, own, clearance, c, edge, startI)
 * @param {{pools: import('../build.js').Pools}} o
 * @returns {Promise<{cranes: {x: number, z: number}[], tanks: {x: number, z: number, hx: number, hz: number}}>}
 */
export async function portModels(ctx, { pools }) {
  const { group, own, clearance, c } = ctx;
  const ids = Object.keys(KIT);
  const kits = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await kit(id)])));
  // leaving the track frees them (and the cache, so a return loads them whole again)
  own({ dispose: () => ids.forEach((id) => forget(id, kits[id].scene)) });
  const put = (id, placements) => {
    if (!placements.length) return;
    const k = kits[id];
    for (const im of instances(k.scene, placements, { shadows: !!k.shadows, receive: true, tweak: (mesh) => tweak(mesh, k) })) {
      im.name = id;
      group.add(im);
    }
  };
  /** True when a footprint (centre, half sizes, yaw) stands clear of the track by `margin`. */
  const clear = (x, z, hx, hz, yaw, margin) => {
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    for (const a of [-1, -0.5, 0, 0.5, 1]) {
      for (const b of [-1, -0.5, 0, 0.5, 1]) {
        const lx = a * hx;
        const lz = b * hz;
        if (clearance(x + lx * cs + lz * sn, z - lx * sn + lz * cs) < margin) return false;
      }
    }
    return true;
  };

  // --- the ship along the quay west of the start, her bow to the east ---------------------------
  const ship = kits.container_ship;
  const [shx, shz] = half(ship);
  const shipX0 = -500; // her transom
  // her keel 11.5 m under the water: in ballast she still shows a band of her red bottom
  put('container_ship', [at(ship, shipX0 + shx, QUAY_Z + 3 + shz, 0, { y: WATER_Y - 11.5 })]);
  // her deck lights on the quay beside her
  for (let x = shipX0 + 20; x < shipX0 + 2 * shx - 10; x += 36) pools.add(x, QUAY_Z - 7, 13, '#ffe3b8', 0.1);

  // --- the cranes on their rails along the quay's edge, booms out over the water ------------------
  const craneZ = QUAY_Z - 8.5;
  const cranes = [-470, -412, -352, -292, -234, -120, -30, 60, 150].map((x) => ({ x, z: craneZ }));
  // the portal's feet stand 1.2 m above the model's origin; the boom (+X) turned out to sea (+Z)
  put('port_crane_sokol', cranes.map((cr) => at(kits.port_crane_sokol, cr.x, cr.z, -Math.PI / 2, { y: -1.2 })));
  for (const cr of cranes) pools.add(cr.x, cr.z, 11, '#ffd9a8', 0.16);

  // --- buildings along the westward run, fronts to the track (+Z), and in the hairpin ------------
  const trucks = [];
  /** A building slid back from the track until clear; returns where its back wall stands. */
  const building = (id, cx, czFront, s = 1, yaw = 0) => {
    const k = kits[id];
    let [hx, hz] = half(k, s);
    if (Math.abs(Math.sin(yaw)) > 0.5) [hx, hz] = [hz, hx];
    let cz = czFront - hz;
    for (let n = 0; n < 80 && !clear(cx, cz, hx, hz, 0, 5); n++) cz -= 1;
    put(id, [at(k, cx, cz, yaw, { s })]);
    pools.add(cx, cz + hz + 5, Math.min(18, hx), '#ffd9a3', 0.22);
    return cz - hz;
  };
  const backA = building('warehouses', -300, 102);
  building('brick_works', -205, 102);
  building('small_warehouse', -170, 104);
  const backC = building('warehouses', -92, 94);
  building('warehouses', 18, 104, 1, Math.PI);
  building('brick_works', 112, 110, 1.15);
  building('small_warehouse', 146, 112);
  building('brick_block', 282, -46);
  // the terminal's offices between the grid and the stacks
  put('brick_block', [at(kits.brick_block, -232, 262, Math.PI / 2)]);
  pools.add(-232, 276, 14, '#ffe1b8', 0.14);

  // trucks backed up to the warehouses' rear doors, cabs to the north
  const truck = kits.container_truck;
  const [, thz] = half(truck);
  for (const [back, x0, n] of [[backA, -330, 5], [backC, -120, 4]]) {
    for (let i = 0; i < n; i++) {
      if (i === 1 || i === 3) continue; // empty bays
      const x = x0 + i * 4.8;
      const z = back - 1.5 - thz;
      if (clearance(x, z) > 6) trucks.push(at(truck, x, z, 0));
    }
  }
  put('container_truck', trucks);

  // --- the tank farm inside the last bend ---------------------------------------------------------
  const tk = kits.storage_tanks;
  const [thx, thz2] = half(tk);
  let tx = -434;
  let tz = 212;
  for (let n = 0; n < 30 && !clear(tx, tz, thx, thz2, 0, 6); n++) tx -= 1;
  put('storage_tanks', [at(tk, tx, tz, 0)]);
  pools.add(tx, tz, 26, '#ffd9a3', 0.08);

  // --- yard gantries over the container blocks, clear of the masts -------------------------------
  const yard = kits.rtg_crane;
  const gantries = [];
  for (const [x, z] of [[-275, 176], [-165, 214], [55, 252], [155, 176]]) {
    const [hx, hz] = half(yard);
    if (clear(x, z, hx, hz, 0, 4)) gantries.push(at(yard, x, z, 0));
  }
  put('rtg_crane', gantries);

  // --- tugs: one standing by the ship's bow, one coming in from the bay ---------------------------
  put('tugboat', [at(kits.tugboat, -236, QUAY_Z + 3 + 2 * shz + 18, Math.PI, { y: WATER_Y }), at(kits.tugboat, -610, QUAY_Z + 120, 0.7, { y: WATER_Y })]);

  // --- floodlight trailers outside the barriers at the corners, lamps to the track ----------------
  const towers = [];
  const lt = kits.light_tower;
  for (const [s, want] of [[ctx.startI * c.step + 40, 1], [560, 1], [760, -1], [1060, 1], [1240, -1], [1500, 1], [1880, -1], [2150, 1]]) {
    const i = Math.round(s / c.step + c.count) % c.count;
    // never on the quay's apron: the cranes' rails run there
    const side = c.z[i] + c.nz[i] * want * 16 > QUAY_Z - 22 ? -want : want;
    const off = side * (ctx.edge(i) + 4.5);
    const x = c.x[i] + c.nx[i] * off;
    const z = c.z[i] + c.nz[i] * off;
    if (clearance(x, z) < 3.5) continue;
    // +Z of the model (its lamps' faces) toward the track
    const yaw = Math.atan2(-c.nx[i] * side, -c.nz[i] * side);
    towers.push(at(lt, x, z, yaw));
    pools.add(x - c.nx[i] * side * 14, z - c.nz[i] * side * 14, 20, '#e6edff', 0.3);
  }
  put('light_tower', towers);

  // --- floodlight masts over the yard and the bends, lamps toward the nearest track ---------------
  const masts = [];
  for (const [x, z] of [[-330, 188], [-220, 226], [-110, 188], [0, 226], [110, 188], [200, 226], [380, 120], [380, 10], [300, -150], [180, -60], [-370, 60], [-520, 300]]) {
    if (clearance(x, z) < 4) continue;
    let best = { d: Infinity, x: 0, z: 0 };
    for (let i = 0; i < c.count; i += 4) {
      const d = Math.hypot(c.x[i] - x, c.z[i] - z);
      if (d < best.d) best = { d, x: c.x[i], z: c.z[i] };
    }
    const yaw = Math.atan2(best.x - x, best.z - z);
    // the lamps face the model's +X: turned a quarter less
    masts.push(at(kits.stadium_light, x, z, yaw - Math.PI / 2));
    const k = Math.min(1, 40 / Math.max(10, best.d));
    pools.add(x + Math.sin(yaw) * best.d * 0.6, z + Math.cos(yaw) * best.d * 0.6, 30, '#dfe6ff', 0.07 + 0.05 * k);
    pools.add(x, z, 12, '#dfe6ff', 0.08);
  }
  put('stadium_light', masts);

  // --- road lights along the track, outside the barriers, arms over the road ---------------------
  const lamps = [];
  const heads = [];
  let side = 1;
  for (let s = 20; s < c.length; s += 42) {
    const i = Math.round(s / c.step) % c.count;
    side = -side;
    const off = side * (ctx.edge(i) + 1.4);
    const x = c.x[i] + c.nx[i] * off;
    const z = c.z[i] + c.nz[i] * off;
    // not on the quay side of the straight: the cranes' portals stand there
    if (z > 305 && x > -500 && x < 170) continue;
    if (clearance(x, z) < 1.2) continue;
    const yaw = Math.atan2(-c.nx[i] * side, -c.nz[i] * side);
    lamps.push(at(kits.street_light, x, z, yaw, { y: -0.4 }));
    const hx = x + Math.sin(yaw) * HEAD.z;
    const hz = z + Math.cos(yaw) * HEAD.z;
    heads.push(new Matrix4().makeRotationY(yaw).setPosition(hx, HEAD.y, hz));
    pools.add(hx, hz, 11, '#ffe2b0', 0.3);
  }
  put('street_light', lamps);
  // the lit glass under each head (the model is one grey part)
  if (heads.length) {
    const g = own(new BoxGeometry(0.34, 0.05, 0.62));
    const m = own(new MeshStandardMaterial({ color: '#fff', emissive: new Color('#ffe9c4'), emissiveIntensity: 14, roughness: 0.4 }));
    const im = new InstancedMesh(g, m, heads.length);
    heads.forEach((h, i) => im.setMatrixAt(i, h));
    im.computeBoundingSphere();
    im.name = 'street-light-glass';
    group.add(im);
  }

  // --- the city across the bay: clusters of towers 1.3 to 2.2 km off, tallest toward the middle ----
  const city = [];
  let seed = 31;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let x = -2700; x <= 2700; x += 520 + rnd() * 260) {
    const centre = Math.exp(-(((x + 200) / 1500) ** 2));
    const s = (0.65 + centre * 0.55 + rnd() * 0.2) / 1;
    city.push(at(kits.night_skyline, x, QUAY_Z + 1350 + rnd() * 700, rnd() * Math.PI * 2, { y: WATER_Y, s }));
  }
  put('night_skyline', city);

  return { cranes, tank: { x: tx, z: tz, hx: thx, hz: thz2 } };
}

/**
 * Per mesh, before it is copied: lit windows glow at dusk, textures stay sharp at grazing angles,
 * untextured parts (shipped without normals so they could be simplified) get creased normals back,
 * a model's lamp material lights up.
 */
function tweak(mesh, k) {
  if (k.crease && !mesh.geometry.attributes.normal) {
    mesh.geometry = toCreasedNormals(mesh.geometry, Math.PI / 5);
  }
  for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
    for (const v of Object.values(m)) if (v?.isTexture) v.anisotropy = 8;
    if (m.emissiveMap) m.emissiveIntensity = 2.4;
    if (k.crease) m.flatShading = false;
    if (k.nofog) m.fog = false;
    if (k.glow && m.name === k.glow) {
      m.emissive = new Color('#fff3dc');
      m.emissiveIntensity = 6;
    }
    m.needsUpdate = true;
  }
}
