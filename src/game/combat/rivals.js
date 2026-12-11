// The rivals: seven cars driven by the game. Their bodies are light copies of the game's own cars
// (public/game/rivals: the cabin left out, a near and a far copy), each in its own paint, its wheels
// split by corner so they turn and steer. Each drives the track as a racing driver does: the racing
// line in its own lane, the speed the bends ahead allow, room made round a car in its way. The
// sideways behaviour and the walls are the player's own (Vehicle); the push is simpler (a power
// curve and the air), set for the player's car so the field races in one class.
import { Box3, BufferGeometry, Color, Group, LOD, Mesh, Sphere, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { assetUrl, withRetry, fetchAsset } from '../../assetUrl.js';
import { Vehicle } from '../../ride/vehicle.js';
import { carById } from '../../cars.js';
import { bakeShadows } from '../../scene/shadowProxy.js';

const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** Each rival body: its paint materials and its engine's recordings (a middle and a high loop). */
export const RIVAL_CARS = {
  'bmw-m4': { paint: /^ARm4_main$/, sound: 'bmw-m4', loops: [3100, 3709, 5006, 6045] },
  aventador: { paint: /^Body$/, sound: 'aventador', loops: [2997, 4003, 5509, 6502] },
  'concept-gt': { paint: /^Paint \d Carmine$/, sound: 'camaro-zl1', loops: [2847, 3987, 4805, 5836] },
  nexia2: { paint: /^Car_Paint_PL$/, sound: 'nexia2', loops: [2762, 4036, 5306, 6012] },
};

/** The field: name, car, paint, pace (share of the full speed), how hard they fight. */
export const FIELD = [
  { name: 'SHER', car: 'concept-gt', paint: '#d7261e', pace: 1.0, aggression: 0.9 },
  { name: 'BURGUT', car: 'bmw-m4', paint: '#1f5fd6', pace: 0.985, aggression: 0.7 },
  { name: 'QOPLON', car: 'aventador', paint: '#f2b705', pace: 0.995, aggression: 0.8 },
  { name: 'BO‘RI', car: 'bmw-m4', paint: '#e9eef2', pace: 0.97, aggression: 0.6 },
  { name: 'ARSLON', car: 'aventador', paint: '#2bb673', pace: 0.975, aggression: 0.75 },
  { name: 'KALXAT', car: 'concept-gt', paint: '#141619', pace: 0.96, aggression: 0.95 },
  { name: 'TULPOR', car: 'nexia2', paint: '#8a2be2', pace: 0.95, aggression: 0.5 },
];

const _v = new Vector3();

/**
 * A rival body, ready to copy: centred on its wheels, standing on the road, its wheels in four
 * pivots (front ones steer) and the paint marked.
 */
async function template(id) {
  const [near, far] = await Promise.all(
    ['', '-far'].map((s) => withRetry(() => gltf.loadAsync(assetUrl(`game/rivals/${id}${s}.glb`))).then((g) => g.scene)),
  );
  // Measured on the near copy, from the triangles themselves (an attribute's own bounds may cover
  // more than the mesh draws): the body in plan, the lowest point of the tyres for the road.
  near.updateMatrixWorld(true);
  const body = new Box3();
  const all = new Box3();
  near.traverse((m) => {
    if (!m.isMesh) return;
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const wheel = mats.some((x) => x.name.endsWith('__wheel'));
    const pos = m.geometry.getAttribute('position');
    const index = m.geometry.getIndex();
    const count = index ? index.count : pos.count;
    for (let k = 0; k < count; k++) {
      _v.fromBufferAttribute(pos, index ? index.getX(k) : k).applyMatrix4(m.matrixWorld);
      all.expandByPoint(_v);
      if (!wheel) body.expandByPoint(_v);
    }
  });
  const centre = body.getCenter(new Vector3());
  const bodySize = body.getSize(new Vector3());
  // the game's own length for the car (cars.js), so a rival is as big as the same car driven
  const length = carById(id).model?.length ?? bodySize.z;
  const scale = length / bodySize.z;
  const shift = new Vector3(-centre.x, -all.min.y, -centre.z);
  const prep = (scene) => {
    const root = new Group();
    const holder = new Group();
    holder.position.copy(shift);
    holder.add(scene);
    root.add(holder);
    root.updateMatrixWorld(true);
    const wheelMeshes = [];
    root.traverse((m) => {
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = true;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((x) => x.name.endsWith('__wheel'))) wheelMeshes.push(m);
    });
    // each wheel mesh: baked into the car's frame, split by the corner each triangle is in
    const pivots = new Map();
    const pivotFor = (corner, box) => {
      let p = pivots.get(corner);
      if (!p) {
        p = new Group();
        p.name = `wheel-${corner}`;
        p.rotation.order = 'YXZ';
        p.userData.front = corner >= 2;
        p.userData.box = new Box3();
        pivots.set(corner, p);
        root.add(p);
      }
      p.userData.box.union(box);
      return p;
    };
    for (const m of wheelMeshes) {
      const g = m.geometry.clone();
      g.applyMatrix4(m.matrixWorld); // root is at the origin: world = car frame
      const pos = g.getAttribute('position');
      const index = g.getIndex();
      const n = index ? index.count / 3 : pos.count / 3;
      const at = (i) => (index ? index.getX(i) : i);
      const lists = [[], [], [], []];
      const boxes = [new Box3(), new Box3(), new Box3(), new Box3()];
      for (let t = 0; t < n; t++) {
        const a = at(t * 3);
        const b = at(t * 3 + 1);
        const c = at(t * 3 + 2);
        const cx = pos.getX(a) + pos.getX(b) + pos.getX(c);
        const cz = pos.getZ(a) + pos.getZ(b) + pos.getZ(c);
        const corner = (cx > 0 ? 1 : 0) + (cz > 0 ? 2 : 0);
        lists[corner].push(a, b, c);
        for (const k of [a, b, c]) boxes[corner].expandByPoint(_v.fromBufferAttribute(pos, k));
      }
      for (let k = 0; k < 4; k++) {
        if (!lists[k].length) continue;
        const piece = new BufferGeometry();
        for (const name of Object.keys(g.attributes)) piece.setAttribute(name, g.attributes[name]);
        piece.setIndex(lists[k]);
        // bounds of this piece alone (the shared attribute holds all four wheels)
        piece.boundingBox = boxes[k].clone();
        piece.boundingSphere = boxes[k].getBoundingSphere(new Sphere());
        const mesh = new Mesh(piece, m.material);
        mesh.castShadow = true;
        const pivot = pivotFor(k, boxes[k]);
        mesh.userData.corner = k;
        pivot.add(mesh);
      }
      m.removeFromParent();
    }
    // the pivots at their wheels' centres, the pieces moved back by as much
    for (const p of pivots.values()) {
      const c = p.userData.box.getCenter(new Vector3());
      p.position.copy(c);
      for (const ch of p.children) ch.position.copy(c).negate();
    }
    root.scale.setScalar(scale);
    return root;
  };
  const t = { id, near: prep(near), far: prep(far), size: bodySize.clone().multiplyScalar(scale), scale, ...RIVAL_CARS[id] };
  // Glass without refraction: a material with transmission makes three.js draw the whole scene a
  // second time each frame for it. Near, a tinted see-through pane drawn once; far, a dark solid one.
  const glass = (root, farCopy) =>
    root.traverse((m) => {
      if (!m.isMesh) return;
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        const seeThrough = mat.transmission > 0 || mat.transparent;
        if (mat.transmission > 0) {
          mat.transmission = 0;
          mat.thickness = 0;
        }
        if (!seeThrough) continue;
        mat.forceSinglePass = true;
        if (farCopy) {
          mat.transparent = false;
          mat.opacity = 1;
          mat.color?.multiplyScalar(0.25);
        } else {
          mat.transparent = true;
          mat.opacity = Math.min(mat.opacity ?? 1, 0.45);
          mat.depthWrite = false;
        }
        mat.needsUpdate = true;
      }
    });
  glass(t.near, false);
  glass(t.far, true);
  // into the sun's shadow map as five draws a copy (body and four wheels), not thirty
  for (const root of [t.near, t.far]) bakeShadows(root, root.children.filter((c) => c.name.startsWith('wheel-')));
  // where the wheels stand: the wheelbase and the wheel radius (in metres, after the scale)
  const ws = t.near.children.filter((c) => c.name.startsWith('wheel-'));
  const zs = ws.map((w) => w.position.z * scale);
  t.wheelbase = zs.length >= 2 ? Math.max(2.2, Math.max(...zs) - Math.min(...zs)) : 2.7;
  t.wheelRadius = ws.length ? (ws.map((w) => w.userData.box.max.y - w.userData.box.min.y).reduce((a, b) => a + b, 0) / ws.length / 2) * scale : 0.34;
  return t;
}

/** A copy of a body for one rival, in its paint (near and far copies share the paint). */
function dress(t, paint) {
  const near = t.near.clone(true);
  const far = t.far.clone(true);
  const cache = new Map();
  for (const root of [near, far]) {
    root.traverse((m) => {
      if (!m.isMesh) return;
      const swap = (mat) => {
        if (!t.paint.test(mat.name)) return mat;
        let c = cache.get(mat.name);
        if (!c) {
          c = mat.clone();
          c.color = new Color(paint);
          c.map = null; // a plain paint, so the colour is the rival's own
          c.metalness = 0.6;
          c.roughness = 0.28;
          if ('clearcoat' in c) {
            c.clearcoat = 1;
            c.clearcoatRoughness = 0.06;
          }
          c.needsUpdate = true;
          cache.set(mat.name, c);
        }
        return c;
      };
      m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    });
  }
  const lod = new LOD();
  lod.addLevel(near, 0);
  lod.addLevel(far, 18);
  const wheels = [near, far].flatMap((r) => r.children.filter((c) => c.name.startsWith('wheel-')));
  return { lod, wheels, materials: [...cache.values()] };
}

const wrapTo = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Rival {
  constructor(spec, t, track, drivetrain) {
    this.spec = spec;
    this.name = spec.name;
    this.isPlayer = false;
    this.local = true; // driven by this game (false: by another game in a room, src/net)
    this.track = track;
    this.template = t;
    const body = dress(t, spec.paint);
    this.root = new Group();
    this.tilt = new Group(); // the body's lean, bounce and tumble, above the road
    this.root.add(this.tilt);
    this.tilt.add(body.lod);
    this.lod = body.lod;
    this.wheels = body.wheels;
    this.paints = body.materials;
    this.vehicle = new Vehicle(track.index);
    this.vehicle.length = t.size.z;
    this.vehicle.width = t.size.x * 0.96;
    this.vehicle.wheelbase = t.wheelbase;
    this.vehicle.mass = 1500;
    this.length = t.size.z;
    this.width = t.size.x * 0.96;
    this.mass = 1500;
    // the push: the player's car's own numbers, so the field is one class. a = aMax·min(1, 14.5/v)
    // with aMax = 0.72·accel follows the player's M4 (its drivetrain and automatic gearbox, run
    // flat out from rest) within 1 km/h over the first 20 s; each rival then scales it by its pace.
    this.aMax = (drivetrain?.accel ?? 10.6) * 0.72 * spec.pace;
    this.drag = drivetrain?.drag ?? 0.00042;
    this.grip = 10.9 * (0.94 + 0.06 * spec.pace); // the corner speeds it plans for, a little under the tyres' 11.8
    this.speed = 0;
    this.spinAngle = 0;
    this.lane = 0;
    this.dodge = 0;
    this.dodgeT = 0;
    this.i = 0;
    this.progress = 0;
    this.health = 100;
    this.reset();
  }

  get x() {
    return this.vehicle.x;
  }
  get z() {
    return this.vehicle.z;
  }
  get heading() {
    return this.vehicle.heading;
  }
  get vy() {
    return this.vehicle.vy;
  }

  reset() {
    this.health = 100;
    this.weapons = [null, null];
    this.shield = 0;
    this.mirror = 0;
    this.boost = 0;
    this.ghost = 0;
    this.wreck = null;
    this.air = null;
    this.think = Math.random();
  }

  place(x, z, heading, i, progress) {
    this.vehicle.place(x, z, heading);
    this.speed = 0;
    this.i = i;
    this.progress = progress;
    this.root.position.set(x, 0, z);
    this.root.rotation.set(0, heading, 0);
  }

  /** A push from outside (a hit, a shove): world velocity change, m/s. */
  push(dvx, dvz) {
    const v = this.vehicle;
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    this.speed = Math.max(0, this.speed + dvx * fx + dvz * fz);
    v.vy += dvx * fz + dvz * -fx;
  }

  kick(yaw) {
    this.vehicle.yawRate += yaw;
  }

  /**
   * One step of the drive.
   * @param {number} dt
   * @param {object} world {cars, go (the race is on), leaderGap: m ahead of the player (+) or behind}
   */
  drive(dt, world) {
    const t = this.track;
    const c = t.centre;
    const n = c.count;
    const v = this.vehicle;
    const near = t.nearest(v.x, v.z, this.i);
    let d = near.i - this.i;
    if (d > n / 2) d -= n;
    if (d < -n / 2) d += n;
    this.i = near.i;
    this.progress += d;
    if (this.wreck) return;
    if (!world.go) {
      this.speed = 0;
      v.step(dt, 0, 0, 0, 0);
      return;
    }
    // where to aim: the racing line ahead, in this car's lane, round whoever is in the way
    const ahead = Math.round(9 + this.speed * 0.42);
    const j = (this.i + ahead) % n;
    // someone in the way within 30 m ahead and close sideways: pick the side with more room
    this.dodgeT -= dt;
    if (this.dodgeT <= 0) this.dodge *= Math.exp(-dt * 0.8);
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    let blocked = 0;
    for (const o of world.cars) {
      if (o === this || o.wreck || o.ghost > 0) continue;
      const dx = o.x - v.x;
      const dz = o.z - v.z;
      const along = dx * fx + dz * fz;
      const side = dx * fz - dz * fx; // + to this car's left
      if (along > 2 && along < 30 && Math.abs(side) < 2.6) {
        const closing = this.speed - (o.speed ?? 0);
        if (closing > -1) {
          // go round on the side away from it, toward the wider part of the road
          const room = c.nx[j] * (o.x - c.x[j]) + c.nz[j] * (o.z - c.z[j]);
          this.dodge = room > 0 ? -3.2 : 3.2;
          this.dodgeT = 1.5;
          if (along < 12 && closing > 4) blocked = Math.max(blocked, closing);
        }
      }
    }
    // a free slot: toward the nearest pod ahead (within 90 m) that is still there
    let seek = null;
    if (world.pods && this.weapons.includes(null)) {
      let best = 90;
      for (const p of world.pods) {
        if (!p.active) continue;
        let ahead = p.i - this.i;
        if (ahead < 0) ahead += n;
        if (ahead > 8 && ahead < best) {
          best = ahead;
          seek = p.off;
        }
      }
    }
    const half = c.w[j] / 2 - 1.5;
    // round a car in the way first, then to a pod, else the racing line in this car's lane
    const want = seek !== null && this.dodgeT <= 0 ? seek : t.line[j] * 0.85 + this.lane + this.dodge;
    const off = Math.max(-half, Math.min(half, want));
    const tx = c.x[j] + c.nx[j] * off;
    const tz = c.z[j] + c.nz[j] * off;
    const ang = wrapTo(Math.atan2(tx - v.x, tz - v.z) - v.heading);
    const wheel = Math.max(-1, Math.min(1, ang * 3.0));
    // the speed the bends ahead allow, and the room to brake down to it
    let vmax = 90;
    for (let k = 0; k < 170; k += 4) {
      const q = (this.i + k) % n;
      const bend = Math.max(1e-4, Math.abs(c.curv[q]));
      const vb = Math.sqrt(this.grip / bend);
      vmax = Math.min(vmax, Math.sqrt(vb * vb + 2 * 7.5 * k));
    }
    // a rival far ahead of the player eases a little, one far behind tries a little harder
    const band = world.band ?? 1;
    vmax *= this.spec.pace * band;
    if (blocked) vmax = Math.min(vmax, this.speed - blocked * 0.3);
    const boost = this.boost > 0 ? 1.6 : 1;
    const top = this.boost > 0 ? 1.12 : 1;
    let a;
    if (this.speed < vmax * top) {
      a = (this.aMax * boost * Math.min(1, 14.5 / Math.max(this.speed, 1)) - this.drag * this.speed * this.speed) * band;
      a = Math.min(a, (vmax * top - this.speed) * 3 + 0.5);
    } else {
      a = -Math.min(9.5, (this.speed - vmax * top) * 2.5 + 1);
    }
    const r = v.step(dt, this.speed, wheel, a, Math.max(0, a));
    if (r.keep < 1) this.speed *= r.keep;
    if (r.scrub > 0.01) this.speed = Math.max(0, this.speed - r.scrub * dt);
    this.speed = Math.max(0, this.speed + a * dt);
    this.lastA = a;
    this.bump = v.bump;
  }

  /** The body where the car is; the wheels turning and steering. */
  pose(dt) {
    const v = this.vehicle;
    this.root.position.set(v.x, 0, v.z);
    this.root.rotation.set(0, v.heading, 0);
    this.spinAngle += (this.speed / this.template.wheelRadius) * dt;
    for (const w of this.wheels) {
      w.rotation.x = this.spinAngle;
      w.rotation.y = w.userData.front ? v.steer : 0;
    }
    // a little lean into the bend and squat under the push
    const tilt = this.tilt;
    if (!this.air) {
      tilt.position.y = 0;
      tilt.rotation.set(Math.max(-0.03, Math.min(0.03, -(this.lastA ?? 0) * 0.003)), 0, Math.max(-0.05, Math.min(0.05, -v.lateral * 0.03)));
    }
  }

  dispose() {
    this.root.removeFromParent();
    for (const m of this.paints) m.dispose();
  }
}

/** Loads the four bodies and their engines' recordings. */
export class RivalGarage {
  constructor() {
    this.templates = new Map();
  }

  async load() {
    await Promise.all(Object.keys(RIVAL_CARS).map(async (id) => this.templates.set(id, await template(id))));
  }

  /** Four loops of each body's engine across its racing revs, decoded for an audio context. */
  async loadSounds(ctx) {
    if (!ctx || this.sounds) return this.sounds;
    const sets = {};
    for (const [id, car] of Object.entries(RIVAL_CARS)) {
      const set = (await import(`../../audio/sets/${car.sound}.json`)).default;
      sets[id] = await Promise.all(
        car.loops.map(async (rpm) => {
          const l = set.loops.find((x) => x.rpm === rpm);
          const b = await (await fetchAsset(assetUrl(`audio/${car.sound}/${l.file}`))).arrayBuffer();
          return { rpm, buffer: await ctx.decodeAudioData(b), loopStart: l.loopStart, loopEnd: l.loopEnd };
        }),
      );
    }
    this.sounds = sets;
    return sets;
  }

  dispose() {
    for (const t of this.templates.values()) {
      for (const root of [t.near, t.far]) {
        root.traverse((m) => {
          if (!m.isMesh) return;
          m.geometry.dispose();
          for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
            for (const v of Object.values(mat)) if (v?.isTexture) v.dispose();
            mat.dispose();
          }
        });
      }
    }
    this.templates.clear();
  }
}
