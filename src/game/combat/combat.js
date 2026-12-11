// The fight on a race track (docs/game/02-weapons.md): seven rivals, cars that collide and dent each
// other, health, wrecks and the way back onto the track, the weapon pods at fixed places round the
// lap, the weapons, the AI that uses them, the rivals' engines, the screen. Called once a frame by
// the race after the player's car has moved.
//
// In a room of friends (src/net) every car has one game that drives it: its owner. A car marked
// `local` is this game's (the player's own, and on the host the AI); the others follow the net.
// Damage, walls, pods and wrecks are worked out by a car's owner alone; the others show them.
import { Box3, Color, Group, PointLight, Sprite, SpriteMaterial, SRGBColorSpace, TextureLoader, Vector3 } from 'three';
import { model } from '../assets.js';
import { assetUrl, withRetry } from '../../assetUrl.js';
import { Effects } from './effects.js';
import { CombatSounds } from './sfx.js';
import { FIELD, Rival, RivalGarage } from './rivals.js';
import { carById } from '../../cars.js';
import { ARSENAL, Weapons } from './weapons.js';
import { CombatHud } from './hud.js';

const rand = (a, b) => a + Math.random() * (b - a);
const _corner = new Vector3();
const textures = new TextureLoader();

// the pods round the lap: metres after the start line, and the three weapons across the road
const STATIONS = [
  [150, ['lochin', 'chaqmoq', 'shamol']],
  [430, ['tuzoq', 'lochin', 'qalqon']],
  [720, ['chaqmoq', 'tolqin', 'lochin']],
  [980, ['shamol', 'tamir', 'chaqmoq']],
  [1250, ['kozgu', 'lochin', 'tuzoq']],
  [1520, ['tolqin', 'chaqmoq', 'shamol']],
  [1800, ['lochin', 'qalqon', 'tuzoq']],
  [2080, ['chaqmoq', 'lochin', 'tolqin']],
];
const POD_BACK = 4.5; // seconds until a taken pod is back
const STEP = 1 / 20; // the longest step of the fight's world; slower frames take several
const FLASH = 400; // candela of a blast's light at its peak, per unit of blast size

/** The player's car, seen the way the fight sees every car. */
class PlayerCar {
  constructor(race) {
    this.race = race;
    this.isPlayer = true;
    this.local = true;
    this.name = 'YOU';
    this.mass = 1600;
    this.reset();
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
  }

  get v() {
    return this.race.vehicle;
  }
  get x() {
    return this.v.x;
  }
  get z() {
    return this.v.z;
  }
  get heading() {
    return this.v.heading;
  }
  get vy() {
    return this.v.sideways(this.speed);
  }
  get length() {
    return this.v.length;
  }
  get width() {
    return this.v.width;
  }
  get speed() {
    const s = this.race.app.sim?.speed ?? 0;
    return this.race.reverse ? -s : s;
  }
  get progress() {
    return this.race.race?.progress ?? 0;
  }
  get i() {
    return this.race.race?.index ?? -1;
  }
  get root() {
    return this.race.stage.car?.root;
  }

  push(dvx, dvz) {
    const v = this.v;
    const sim = this.race.app.sim;
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const along = dvx * fx + dvz * fz;
    if (sim && !this.race.reverse) sim.speed = Math.max(0, sim.speed + along);
    v.vy += dvx * fz - dvz * fx;
  }

  kick(yaw) {
    this.v.yawRate += yaw;
  }
}

export class Combat {
  /** @param {import('../race.js').Race} race */
  constructor(race) {
    this.race = race;
    this.track = race.track;
    this.group = new Group();
    this.group.name = 'combat';
    this.track.group.add(this.group);
    this.fx = new Effects(this.group);
    this.sfx = new CombatSounds(race.app.audio);
    this.garage = new RivalGarage();
    this.weapons = new Weapons(this);
    this.player = new PlayerCar(race);
    this.rivals = [];
    this.humans = new Map(); // a room's friends: their cars, by player id (src/net)
    this._field = [];
    this.net = null; // the race's link to a room (src/net/netRace.js), or none
    this.pods = [];
    this.lights = [];
    this.loaded = false;
    this.engines = [];
    // what this race has: a field of rivals, the weapon pods (the event sets them, race.js)
    this.rules = { rivals: true, weapons: true };
  }

  get cars() {
    return this._cars;
  }

  async load(onProgress) {
    const step = (k) => onProgress?.(k);
    await Promise.all([this.fx.load(), this.garage.load()]);
    step(0.5);
    const [missile, mine, pod] = await Promise.all([model('missile'), model('landmine'), model('power_cell')]);
    this._missile = this._fit(missile, 2.4, 'z');
    this._mine = this._fit(mine, 1.15, 'x');
    this._pod = this._fit(pod, 1.5, 'y');
    // the field, on the grid behind the player
    const drivetrain = this.race.app.config?.drivetrain;
    FIELD.forEach((spec, k) => {
      const r = new Rival(spec, this.garage.templates.get(spec.car), this.track, drivetrain);
      r.lane = [-2.2, 1.8, -1.0, 2.4, 0.6, -2.6, 1.2][k % 7];
      this.rivals.push(r);
      this.group.add(r.root);
    });
    this._field = this.rivals;
    this._cars = [this.player, ...this.rivals];
    await this._pods();
    // two lights for the blasts: always there (a light coming and going recompiles every material)
    for (let k = 0; k < 2; k++) {
      const l = new PointLight('#ffa060', 0, 32, 2);
      l.position.set(0, -100, 0);
      this.group.add(l);
      this.lights.push({ light: l, t: 0 });
    }
    this.hud = new CombatHud(this.race.app.hud.root);
    // the effects stay out of the ambient occlusion (see post.js)
    const scene = this.race.stage.scene;
    scene.userData.noAo = [...(scene.userData.noAo ?? []), ...Object.values(this.fx.layers).map((l) => l.mesh)];
    this.hud.show(false);
    this._bindInput();
    this.loaded = true;
    step(1);
  }

  /** A model scaled so that its size along `axis` is `size` metres, centred, standing on y = 0. */
  _fit(scene, size, axis) {
    scene.updateMatrixWorld(true);
    const box = new Box3().setFromObject(scene);
    const s = size / box.getSize(new Vector3())[axis];
    const c = box.getCenter(new Vector3());
    const holder = new Group();
    const inner = scene.clone(true);
    inner.scale.setScalar(s);
    inner.position.set(-c.x * s, -box.min.y * s, -c.z * s);
    inner.traverse((m) => {
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    holder.add(inner);
    return holder;
  }

  makeMissile() {
    const m = this._missile.clone(true);
    // centred on its height too, so it flies level at its y
    m.children[0].position.y -= 0.2;
    return m;
  }

  makeMine() {
    return this._mine.clone(true);
  }

  /** The models that only appear when fired, for the race's shader warm-up (see race.js). */
  warmObjects() {
    return [this._missile, this._mine].filter(Boolean);
  }

  async _pods() {
    const t = this.track;
    const c = t.centre;
    const icons = {};
    for (const id of Object.keys(ARSENAL)) {
      const tex = await withRetry(() => textures.loadAsync(assetUrl(`game/icons/${id}.png`)));
      tex.colorSpace = SRGBColorSpace;
      icons[id] = tex;
    }
    this._icons = icons;
    const startS = t.startI * c.step;
    for (const [s, ids] of STATIONS) {
      const i = Math.round(((startS + s) % c.length) / c.step) % c.count;
      const half = c.w[i] / 2;
      ids.forEach((id, k) => {
        const off = (k - 1) * half * 0.5;
        const x = c.x[i] + c.nx[i] * off;
        const z = c.z[i] + c.nz[i] * off;
        const mesh = this._pod.clone(true);
        mesh.position.set(x, 0.6, z);
        this.group.add(mesh);
        const col = new Color(ARSENAL[id].color);
        const icon = new Sprite(new SpriteMaterial({ map: icons[id], color: col, transparent: true, depthWrite: false, fog: true }));
        icon.scale.set(1.1, 1.1, 1);
        icon.position.set(x, 2.95, z);
        icon.renderOrder = 25;
        this.group.add(icon);
        const pod = { id, x, z, i, off, mesh, icon, active: true, back: 0, phase: Math.random() * 6 };
        pod.glow = this.fx.spawn('glow', { x, y: 1.45, z, life: 1e9, size0: 2.5, size1: 2.5, bright: 2.2, alpha: 0.85, tint: col, fadeIn: 0.01, fadeOut: 1e-6 });
        this.pods.push(pod);
      });
    }
  }

  /** To the grid: everyone whole, nothing held, the road clear. */
  start() {
    const t = this.track;
    const c = t.centre;
    const n = c.count;
    this.weapons.clear();
    this.player.reset();
    this.player.finishTime = null;
    const rules = this.rules;
    const grid = (r, slot) => {
      r.reset();
      r.lapsDone = 0;
      r.lapStart = 0;
      r.lapTimes = [];
      r.finishTime = null;
      const wrapd = ((slot.i - t.startI + n / 2) % n + n) % n - n / 2;
      r.place(slot.x, slot.z, slot.heading, slot.i, wrapd);
    };
    for (const h of this.humans.values()) h.root.visible = false;
    if (this.net) {
      // a room's race: the field the host sent, each car on its slot
      this._field = this._netField(grid);
    } else {
      this._field = rules.rivals ? this.rivals : [];
      // the grid round the player's slot
      const mine = this.race.playerSlot ?? 0;
      const free = t.slots.map((s, k) => k).filter((k) => k !== mine);
      this.rivals.forEach((r, k) => {
        r.local = true;
        grid(r, t.slots[free[k]]);
        r.root.visible = rules.rivals;
      });
    }
    this._cars = [this.player, ...this._field];
    this._live = new Set(this._cars);
    for (const p of this.pods) this._podOn(p, rules.weapons);
    this.paused = false;
    for (const e of this.engines) e.out.gain.value = 0.42;
    this.hud?.show(true);
    this.hud?.rules(rules);
    this.hud?.weapons(this.player.weapons);
  }

  /**
   * The field of a room's race (the host's start message): the friends' cars, driven by their own
   * games, and the AI, driven by the host's (on a guest it follows the net like a friend's car).
   */
  _netField(grid) {
    const net = this.net;
    const t = this.track;
    const field = [];
    this.player.netId = net.me;
    for (const r of this.rivals) r.root.visible = false;
    for (const e of net.field) {
      if (e.id === net.me) continue;
      const r = e.ai != null ? this.rivals[e.ai] : this._human(e);
      if (!r) continue;
      r.local = e.ai != null && net.isHost;
      r.netId = e.id;
      r.net = null;
      r.netErr = null;
      r.netRpm = 0;
      grid(r, t.slots[e.slot]);
      r.root.visible = true;
      field.push(r);
    }
    return field;
  }

  /** A friend's car: the body of the car they chose, in their paint, with its engine. */
  _human(e) {
    const key = `${e.car}|${e.paint}`;
    let r = this.humans.get(e.id);
    if (r && r.humanKey !== key) {
      this.dropHuman(e.id);
      r = null;
    }
    if (!r) {
      const tmpl = this.garage.templates.get(e.car);
      if (!tmpl) return null;
      r = new Rival({ name: e.name, car: e.car, paint: e.paint, pace: 1, aggression: 0 }, tmpl, this.track, null);
      r.human = true;
      r.humanKey = key;
      this.humans.set(e.id, r);
      this.group.add(r.root);
      this._engineFor(r);
    }
    r.name = e.name;
    r.spec.name = e.name;
    return r;
  }

  /** A friend left the room: their car goes. */
  dropHuman(id) {
    const r = this.humans.get(id);
    if (!r) return;
    r.wreck?.fire?.stop();
    const k = this.engines.findIndex((e) => e.r === r);
    if (k >= 0) {
      for (const v of this.engines[k].voices) v.src.stop();
      this.engines[k].out.disconnect();
      this.engines.splice(k, 1);
    }
    r.dispose();
    this.humans.delete(id);
    if (this._field.includes(r)) {
      this._field = this._field.filter((x) => x !== r);
      this._cars = [this.player, ...this._field];
      this._live = new Set(this._cars);
    }
  }

  /** Off the track (back to the garage): quiet, nothing in flight, the screen hidden. */
  pause() {
    this.paused = true;
    this.weapons.clear();
    for (const c of this._cars ?? []) {
      c.wreck?.fire?.stop();
      c.wreck = null;
      c.air = null;
    }
    this.sfx.stopAll();
    for (const e of this.engines) e.out.gain.value = 0;
    for (const h of this.humans.values()) h.root.visible = false;
    this.hud?.show(false);
  }

  _podOn(p, on) {
    p.active = on;
    p.mesh.visible = on;
    p.icon.visible = on;
    if (p.glow) p.glow.alpha = on ? 0.85 : 0;
  }

  // --- the frame ---------------------------------------------------------------------------------

  /**
   * @param {number} dt the frame's step for looks (clamped by the stage)
   * @param {number} [real] the time that really passed. The player's car runs on it (its physics
   *   sub-steps), so the field, the weapons, the wrecks and the effects do too, in steps of at most
   *   a twentieth of a second: a slow frame must not hand the player free metres.
   */
  update(dt, real = dt) {
    if (!this.loaded || this.paused) return;
    const race = this.race.race;
    const go = race?.state === 'go' || race?.state === 'finished';
    const cam = this.race.stage.camera;
    // sounds once there is an audio context
    if (this.race.app.audio?.ctx) {
      this.sfx.load();
      if (!this._enginesOn) this._startEngines();
      this.sfx.listen(cam);
    }
    let left = Math.min(Math.max(real, dt), 1);
    do {
      const step = Math.min(left, STEP);
      this._step(step, go, cam);
      left -= step;
    } while (left > 1e-6);
    this._engines();
    this._screen();
  }

  /** The other cars in this race (none in a time attack; in a room, the friends and the AI). */
  get field() {
    return this._field;
  }

  /** One step of the fight's world. */
  _step(dt, go, cam) {
    // the gap between the leader of the rivals and the player: a gentle band, never a leash
    const pp = this.player.progress;
    const field = this.field;
    const pods = this.rules.weapons ? this.pods : null;
    for (const r of field) {
      if (r.local === false) {
        this.net.follow(r);
        continue;
      }
      const gap = (r.progress - pp) * this.track.centre.step;
      const band = gap > 150 ? 0.94 : gap < -150 ? 1.05 : 1;
      r.drive(dt, { cars: this._cars, go, band, pods });
    }
    this._laps(field);
    this._contacts(dt);
    this._states(dt);
    this._wallDamage(dt);
    this._pickups(dt);
    for (const r of field) this._ai(r, dt);
    this.weapons.update(dt);
    this._wrecks(dt);
    for (const r of field) r.pose(dt);
    this._poseAir(this.player, dt);
    for (const r of field) this._poseAir(r, dt);
    this._podsTurn(dt);
    this._flashes(dt);
    this._wreckCamera(dt, cam);
    this.fx.update(dt, cam);
  }

  /** Each rival's laps as it crosses the line: its lap times and, after the last, its finish. */
  _laps(field) {
    const race = this.race.race;
    if (!race || !(race.state === 'go' || race.state === 'finished')) return;
    const n = this.track.centre.count;
    for (const r of field) {
      if (r.local === false) continue; // a friend's game times its own laps
      const done = Math.floor(r.progress / n);
      if (done <= r.lapsDone || r.progress <= 0) continue;
      r.lapTimes.push(race.time - r.lapStart);
      r.lapStart = race.time;
      r.lapsDone = done;
      if (done >= this.race.laps && r.finishTime == null) {
        r.finishTime = race.time;
        this.net?.finished(r, r.finishTime, r.lapTimes);
      }
    }
  }

  /** The player is home (the race's own clock, to the thousandth). */
  playerFinished(total) {
    this.player.finishTime = total;
    this.net?.finished(this.player, total, this.race.race?.lapTimes);
  }

  /**
   * The order at `now`: finishers by their times, the others by the time they are on course for
   * (their average speed so far over what they have left), marked as estimated.
   */
  standings(now, laps) {
    const c = this.track.centre;
    const goal = laps * c.count;
    const rows = this._cars.map((car) => {
      let time = car.finishTime;
      let projected = false;
      if (time == null) {
        const left = Math.max(0, goal - car.progress) * c.step;
        const v = Math.max(8, (Math.max(car.progress, 1) * c.step) / Math.max(now, 1));
        time = now + left / v;
        projected = true;
      }
      const laps_ = car.isPlayer ? this.race.race?.lapTimes : car.lapTimes;
      const model = car.isPlayer ? this.race.app.config : carById(car.spec.car);
      return {
        name: car.isPlayer ? 'YOU' : car.name,
        car: `${model.make} ${model.name}`,
        isPlayer: !!car.isPlayer,
        human: !!car.human,
        time,
        projected,
        bestLap: laps_?.length ? Math.min(...laps_) : NaN,
      };
    });
    rows.sort((a, b) => a.time - b.time);
    rows.forEach((r, i) => (r.place = i + 1));
    return rows;
  }

  // --- cars against cars ---------------------------------------------------------------------------

  /** Two circles along each car; the deepest overlap of a pair pushes them apart and trades speed. */
  _contacts() {
    const cars = this._cars;
    for (let a = 0; a < cars.length; a++) {
      const A = cars[a];
      if (A.wreck || A.ghost > 0) continue;
      for (let b = a + 1; b < cars.length; b++) {
        const B = cars[b];
        if (B.wreck || B.ghost > 0) continue;
        // two cars of other games: theirs to settle
        if (A.local === false && B.local === false) continue;
        const dx = B.x - A.x;
        const dz = B.z - A.z;
        if (dx * dx + dz * dz > 49) continue;
        const ca = this._circles(A);
        const cb = this._circles(B);
        let best = null;
        for (const p of ca) {
          for (const q of cb) {
            const ex = q.x - p.x;
            const ez = q.z - p.z;
            const d = Math.hypot(ex, ez);
            const pen = p.r + q.r - d;
            if (pen > 0 && (!best || pen > best.pen)) best = { pen, nx: ex / Math.max(d, 1e-3), nz: ez / Math.max(d, 1e-3), x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 };
          }
        }
        if (!best) continue;
        const ma = A.mass;
        const mb = B.mass;
        const sa = mb / (ma + mb);
        const sb = ma / (ma + mb);
        // each game moves its own cars; the other side does the same on its own
        if (A.local !== false) this._shift(A, -best.nx * best.pen * sa, -best.nz * best.pen * sa);
        if (B.local !== false) this._shift(B, best.nx * best.pen * sb, best.nz * best.pen * sb);
        const va = this._vel(A);
        const vb = this._vel(B);
        const rel = (vb.x - va.x) * best.nx + (vb.z - va.z) * best.nz; // < 0: closing
        if (rel >= 0) continue;
        const e = 0.22;
        const j = (-(1 + e) * rel) / (1 / ma + 1 / mb);
        if (A.local !== false) A.push((-j * best.nx) / ma, (-j * best.nz) / ma);
        if (B.local !== false) B.push((j * best.nx) / mb, (j * best.nz) / mb);
        // a blow off the centre turns the car
        const turn = (car, sign) => {
          const fx = Math.sin(car.heading);
          const fz = Math.cos(car.heading);
          const along = (best.x - car.x) * fx + (best.z - car.z) * fz;
          const side = best.nx * fz - best.nz * fx;
          car.kick(((sign * along * side * j) / (car.mass * 2.2)) * 0.9);
        };
        if (A.local !== false) turn(A, -1);
        if (B.local !== false) turn(B, 1);
        const hard = -rel;
        if (hard > 2.5) {
          const dmg = Math.min(22, (hard - 2.5) * 1.5);
          this._damage(A, dmg * sb * 1.4, B, 'urilish');
          this._damage(B, dmg * sa * 1.4, A, 'urilish');
        }
        if (hard > 1.2 && (this._contactT ?? 0) <= 0) {
          this._contactT = 0.12;
          const mvx = (va.x + vb.x) / 2;
          const mvz = (va.z + vb.z) / 2;
          this.fx.sparks(best.x, 0.6, best.z, mvx, mvz, Math.min(40, 8 + hard * 3));
          const id = hard > 14 ? ['crash_big', 'crash_metal'] : hard > 6 ? ['crash_metal', 'crash_concrete', 'metal_big'] : ['metal_hit', 'debris'];
          this.sfx.play(id, best.x, 0.6, best.z, { gain: Math.min(1.3, 0.35 + hard * 0.06), near: 6 });
          if (hard > 10) this.sfx.play('glass', best.x, 0.8, best.z, { gain: 0.5, near: 6 });
        }
      }
    }
    this._contactT = (this._contactT ?? 0) - 1 / 60;
  }

  _circles(car) {
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const r = car.width / 2;
    const k = Math.max(0, car.length / 2 - r);
    return [
      { x: car.x + fx * k, z: car.z + fz * k, r },
      { x: car.x - fx * k, z: car.z - fz * k, r },
    ];
  }

  _vel(car) {
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const s = car.speed * (car.isPlayer ? Math.cos(car.v.slide) : 1); // along the body: a handbrake turn has some across
    return { x: fx * s + fz * car.vy, z: fz * s - fx * car.vy };
  }

  _shift(car, dx, dz) {
    const v = car.isPlayer ? car.v : car.vehicle;
    v.x += dx;
    v.z += dz;
  }

  // --- damage, wrecks, the way back ----------------------------------------------------------------

  _damage(car, dmg, from, kind) {
    if (dmg <= 0 || car.wreck || car.ghost > 0 || car.local === false) return;
    car.health -= dmg;
    if (car.isPlayer) this.hud.hurt();
    if (car.health <= 0) this._wreck(car, from, kind);
  }

  /**
   * A weapon hit `target`. A shield takes it whole; a mirror sends it back; otherwise the damage,
   * a push, a turn, a jump.
   */
  hit(target, dmg, from, kind, o = {}) {
    if (target.wreck || target.ghost > 0) return;
    // a car another game drives: that game decides; here only what it will show
    if (target.local === false) return this._hitFar(target, from, o);
    if (target.shield > 0) {
      target.shield = 0;
      this.fx.zap(target.x, 1, target.z, 1.3);
      this.sfx.play('reflect', target.x, 1, target.z, { gain: 0.9 });
      this._feed(from, target, kind, 'qalqon');
      this.net?.hitReport(target, from, kind, 0, 'qalqon');
      return;
    }
    if (target.mirror > 0 && from && from !== target) {
      target.mirror = 0;
      this.sfx.play('reflect', target.x, 1, target.z, { gain: 1 });
      this.fx.zap(target.x, 1, target.z, 1);
      if (o.shot) this.weapons.reflect(o.shot, target);
      else this.hit(from, dmg, target, kind, { ...o, push: o.push ? [-o.push[0], -o.push[1]] : undefined, shot: null });
      this._feed(target, from, 'kozgu');
      // a blow without a shot (the shock wave) goes back to a friend's car through its own game
      this.net?.hitReport(target, from, kind, 0, 'kozgu', o.shot ? 0 : dmg);
      return;
    }
    if (o.push) target.push(o.push[0], o.push[1]);
    if (o.kick) target.kick(o.kick);
    if (o.slow) target.push(-Math.sin(target.heading) * target.speed * (1 - o.slow), -Math.cos(target.heading) * target.speed * (1 - o.slow));
    if (o.hop) target.air = { t: 0, vy: o.hop, y: 0, rx: 0, rz: 0, wx: rand(-2, 2) * (o.hop / 6), wz: (o.spin ?? rand(-3, 3)) * 0.6 };
    if (o.spin) target.kick(o.spin);
    const was = target.health;
    this._damage(target, dmg, from, kind);
    if (from?.isPlayer && target !== from) this.hud.marker(`−${Math.round(Math.min(was, dmg))}`, ARSENAL[kind]?.color ?? '#ffd27a');
    if (target.isPlayer) this.race.stage.shake?.(0.5);
    if (!target.wreck) this._feed(from, target, kind);
    this.net?.hitReport(target, from, kind, Math.min(was, dmg), null);
  }

  /**
   * A shot or a blast reached a car another game drives. Its game decides the damage; this one
   * shows what that game will do with a shield or a mirror up (the same timers, from the net), so
   * a rocket on a friend's mirror turns back here too.
   */
  _hitFar(target, from, o) {
    if (target.shield > 0) {
      target.shield = 0;
      this.fx.zap(target.x, 1, target.z, 1.3);
      this.sfx.play('reflect', target.x, 1, target.z, { gain: 0.9 });
      return;
    }
    if (target.mirror > 0 && o.shot && from !== target) {
      target.mirror = 0;
      this.sfx.play('reflect', target.x, 1, target.z, { gain: 1 });
      this.fx.zap(target.x, 1, target.z, 1);
      this.weapons.reflect(o.shot, target);
    }
  }

  /**
   * Another game's car took a hit from this game's car (its game's report): the marker and the
   * line in the feed here, and a mirror's blow sent back onto this game's car.
   */
  reported(target, from, kind, dmg, blocked, back) {
    if (!target || !from) return;
    if (blocked) {
      this._feed(from, target, kind, blocked);
      if (blocked === 'kozgu' && back > 0 && from.local !== false) this.hit(from, back, target, kind, {});
      return;
    }
    if (from.isPlayer && dmg > 0) this.hud.marker(`−${Math.round(dmg)}`, ARSENAL[kind]?.color ?? '#ffd27a');
    if (!target.wreck) this._feed(from, target, kind);
  }

  _wreck(car, from, kind) {
    car.health = 0;
    car.wreck = { t: 0, from };
    car.weapons = [null, null];
    car.shield = car.mirror = car.boost = 0;
    // a far car's tumble comes from its own game
    if (!car.air && car.local !== false) car.air = { t: 0, vy: 9, y: 0, rx: 0, rz: 0, wx: rand(-3, 3), wz: rand(-5, 5) };
    this.fx.explosion(car.x, 0, car.z, 1.25);
    this.flash(car.x, 1.6, car.z, 1.5);
    this.sfx.play(['explosion_large', 'explosion_whoosh'], car.x, 1, car.z, { gain: 1.4, near: 16, far: 2000 });
    this.sfx.play('crash_big', car.x, 0.5, car.z, { gain: 1.0, near: 10, at: 0.05 });
    this.sfx.play('glass', car.x, 0.8, car.z, { gain: 0.7, near: 8, at: 0.1 });
    car.wreck.fire = this.sfx.loop('fire_loop', car.x, 0.8, car.z, { gain: 0.6, near: 6 });
    car.wreck.burn = this.fx.burn(() => (car.wreck ? { x: car.x, y: (car.air?.y ?? 0) * 0.5, z: car.z } : null), 2.6);
    const who = car.isPlayer ? 'YOU' : car.name;
    const by = from && from !== car ? (from.isPlayer ? 'YOU' : from.name) : null;
    this.hud.feed(by ? `<em style="color:${ARSENAL[kind]?.color ?? '#ffb070'}">${by}</em> → ${who} <em>WRECKED</em>` : `${who} <em>WRECKED</em>`);
    if (car.isPlayer) this.race.app.hud.ride.banner('WRECKED', 1800, 'warn', 'back on the track in a moment…');
    if (from?.isPlayer && car !== from) this.hud.marker('WRECKED!', '#ff7a3a');
    if (car.local !== false) this.net?.wrecked(car, from, kind);
  }

  /** Another game's car was wrecked (its game's word): the blast and the fire here. */
  wreckedFar(car, from, kind) {
    if (!car || car.wreck) return;
    this._wreck(car, from, kind);
  }

  /** Another game's car is back on the road. */
  respawnedFar(car, hp = 100) {
    if (!car) return;
    car.wreck?.fire?.stop();
    car.wreck = null;
    car.health = hp;
    car.ghost = 2.5;
    this.sfx.play('repair', car.x, 1, car.z, { gain: 0.3 });
  }

  _wrecks(dt) {
    for (const car of this._cars) {
      if (car.ghost > 0) car.ghost -= dt;
      const w = car.wreck;
      if (!w) continue;
      w.t += dt;
      if (car.local === false) {
        // a far car slides and comes back by its own game's word
        w.burn?.(dt);
        w.fire?.set(car.x, 0.8, car.z);
        continue;
      }
      // the wreck slides to a stop
      if (car.isPlayer) {
        const sim = this.race.app.sim;
        if (sim) sim.speed *= Math.exp(-dt * 2.5);
      } else {
        car.speed *= Math.exp(-dt * 2.5);
        car.vehicle.step(dt, car.speed, 0, 0, 0);
      }
      w.burn?.(dt);
      w.fire?.set(car.x, 0.8, car.z);
      if (w.t > 2.6) this._respawn(car);
    }
  }

  /** Back on the road 25 m behind the wreck, pointing the right way, for a moment untouchable. */
  _respawn(car, hp = 100) {
    const t = this.track;
    const c = t.centre;
    const n = c.count;
    const near = t.nearest(car.x, car.z, car.i ?? -1);
    const i = (near.i - Math.round(25 / c.step) + n) % n;
    const lane = car.isPlayer ? 0 : car.lane ?? 0;
    const x = c.x[i] + c.nx[i] * lane;
    const z = c.z[i] + c.nz[i] * lane;
    const heading = Math.atan2(c.tx[i], c.tz[i]);
    car.wreck?.fire?.stop();
    car.wreck = null;
    car.air = null;
    car.health = hp;
    car.ghost = 2.5;
    if (car.isPlayer) {
      const race = this.race;
      const sim = race.app.sim;
      const prog = race.race;
      race.placeCar(x, z, heading);
      if (sim) sim.speed = 8;
      if (prog) {
        const d = ((i - prog.index + n / 2) % n + n) % n - n / 2;
        prog.index = i;
        prog.progress += d;
      }
    } else {
      const d = ((i - car.i + n / 2) % n + n) % n - n / 2;
      car.place(x, z, heading, i, car.progress + d);
      car.speed = 8;
    }
    this.sfx.play('repair', x, 1, z, { gain: car.isPlayer ? 0.6 : 0.3 });
    this.net?.respawned(car);
  }

  /**
   * R in a room's race (no rewinding the shared clock): back on the road a little behind, the
   * way a wreck comes back, once every few seconds.
   */
  recover() {
    const p = this.player;
    if (p.wreck || (this._recoverT ?? 0) > performance.now()) return false;
    this._recoverT = performance.now() + 4000;
    p.air = null;
    // a way back onto the road, not a repair: the damage stays
    this._respawn(p, p.health);
    return true;
  }

  /** A car in the air after a blast: it rises, tumbles a little and lands; the body is posed so. */
  _poseAir(car, dt) {
    const root = car.isPlayer ? car.root : car.tilt;
    if (!root) return;
    if (car.local === false) return this._poseFar(car, root);
    const a = car.air;
    car.lift = 0;
    car.tiltX = 0;
    car.tiltZ = 0;
    if (!a) {
      // on its wheels (the race poses the player's car each frame by heading alone)
      if (car.isPlayer) {
        root.position.y = 0;
        root.rotation.x = 0;
        root.rotation.z = 0;
      }
      return;
    }
    a.t += dt;
    a.vy -= 22 * dt;
    a.y += a.vy * dt;
    a.rx += a.wx * dt;
    a.rz += a.wz * dt;
    if (a.y <= 0 && a.t > 0.1) {
      if (a.vy < -6 && !car.wreck) {
        // a hard landing bounces once
        a.vy *= -0.25;
        a.y = 0;
        this.sfx.play(['metal_hit', 'crash_concrete'], car.x, 0.3, car.z, { gain: 0.6 });
        this.fx.sparks(car.x, 0.2, car.z, 0, 0, 14);
      } else if (!car.wreck) {
        car.air = null;
        root.position.y = 0;
        root.rotation.x = 0;
        root.rotation.z = 0;
        return;
      } else {
        // a wreck rolls to a stop where it fell, settling the way a car can lie: on its wheels or
        // its roof lengthwise, on its wheels, a side or its roof crosswise
        a.y = 0;
        a.vy = 0;
        a.wx = 0;
        a.wz = 0;
        const toward = (v, step) => v + (Math.round(v / step) * step - v) * Math.min(1, dt * 6);
        a.rx = toward(a.rx, Math.PI);
        a.rz = toward(a.rz, Math.PI / 2);
      }
    }
    // upright again as it lands, unless wrecked
    const settle = car.wreck ? 1 : Math.max(0, 1 - a.t / 1.4);
    if (car.isPlayer) {
      root.rotation.set(0, car.heading, 0);
      root.rotateX(a.rx * settle);
      root.rotateZ(a.rz * settle);
    } else {
      root.rotation.set(a.rx * settle, 0, a.rz * settle);
    }
    // the body turns about its foot; lift it so its lowest corner is on the road (or in the air)
    root.updateMatrix();
    const q = root.quaternion;
    const hw = car.width / 2;
    const hl = car.length / 2;
    let low = Infinity;
    for (const x of [-hw, hw]) {
      for (const y of [0, 1.35]) {
        for (const z of [-hl, hl]) low = Math.min(low, _corner.set(x, y, z).applyQuaternion(q).y);
      }
    }
    root.position.y = Math.max(0, a.y) - low;
    // the pose as the other games in a room draw it
    car.lift = root.position.y;
    car.tiltX = a.rx * settle;
    car.tiltZ = a.rz * settle;
  }

  /** A far car in the air (a blast, a wreck): the lift and the tumble its own game drew. */
  _poseFar(car, root) {
    const n = car.net;
    const up = n && (n.lift > 0.005 || Math.abs(n.ax) > 0.005 || Math.abs(n.az) > 0.005);
    if (!up) {
      if (car.air?.net) {
        car.air = null;
        root.position.y = 0;
        root.rotation.set(0, 0, 0);
      }
      return;
    }
    if (!car.air?.net) car.air = { net: true, y: 0 };
    car.air.y = n.lift;
    root.rotation.set(n.ax, 0, n.az);
    root.position.y = n.lift;
  }

  /**
   * While the player's car is a wreck the camera stands back and circles it slowly (out of the
   * fire), easing out from where the chase camera was.
   */
  _wreckCamera(dt, cam) {
    const w = this.player.wreck;
    if (!w) {
      this._wreckCam = null;
      return;
    }
    const p = this.player;
    if (!this._wreckCam) this._wreckCam = { from: cam.position.clone(), a0: p.heading + Math.PI * 0.8 };
    const k = Math.min(1, w.t / 0.6);
    const ease = 1 - (1 - k) ** 3;
    const ang = this._wreckCam.a0 + w.t * 0.32;
    const dist = 13 + w.t * 1.8;
    _corner.set(p.x + Math.sin(ang) * dist, 4.4 + w.t, p.z + Math.cos(ang) * dist);
    cam.position.lerpVectors(this._wreckCam.from, _corner, ease);
    cam.lookAt(p.x, 0.9, p.z);
  }

  /** Walls hurt too: the harder the blow, the more. */
  _wallDamage() {
    for (const car of this._cars) {
      if (car.local === false) continue;
      const b = car.isPlayer ? car.v.bump : car.vehicle.bump;
      const was = car._bumpWas ?? 0;
      car._bumpWas = b;
      if (b > was + 0.12 && b > 0.3) {
        this._damage(car, (b - 0.25) * 18, null, 'devor');
        this.sfx.play(b > 0.7 ? ['crash_concrete', 'crash_metal'] : ['metal_hit', 'debris'], car.x, 0.5, car.z, { gain: Math.min(1.2, b), near: 6 });
        this.fx.sparks(car.x + Math.sin(car.heading) * car.length * 0.4, 0.5, car.z + Math.cos(car.heading) * car.length * 0.4, 0, 0, 18);
      }
    }
  }

  // --- held states: shield, mirror, boost -------------------------------------------------------

  _states(dt) {
    for (const car of this._cars) {
      if (car.shield > 0) car.shield -= dt;
      if (car.mirror > 0) car.mirror -= dt;
      if (car.boost > 0) {
        car.boost -= dt;
        // flames from the exhausts
        const fx = Math.sin(car.heading);
        const fz = Math.cos(car.heading);
        const lx = fz;
        const lz = -fx;
        for (const s of [-0.42, 0.42]) {
          const at = (p, back) => {
            p.x = car.x - Math.sin(car.heading) * (car.length / 2 + back) + Math.cos(car.heading) * s;
            p.z = car.z - Math.cos(car.heading) * (car.length / 2 + back) - Math.sin(car.heading) * s;
            p.y = 0.42 + (car.air?.y ?? 0);
          };
          const f = this.fx.spawn('fireball', { life: 0.07, size0: 0.75, size1: 0.45, bright: 3.2, frame0: Math.floor(Math.random() * 24), tint: new Color('#9fe9ff'), fadeIn: 0.01, follow: (p) => at(p, 0.25) });
          if (f) at(f, 0.25);
          const g = this.fx.spawn('glow', { life: 0.05, size0: 0.9, size1: 0.7, bright: 2.4, tint: new Color('#5fd4ff'), fadeIn: 0.01, follow: (p) => at(p, 0.15) });
          if (g) at(g, 0.15);
        }
        void lx;
        void lz;
        if (car.isPlayer) {
          const sim = this.race.app.sim;
          if (sim && sim.state === 'running' && !this.race.reverse) sim.speed = Math.min(sim.speed + 6 * dt, 95);
        }
      }
    }
  }

  /** Shield and mirror around a car, as long as they last. */
  aura(car, kind) {
    const col = new Color(kind === 'qalqon' ? '#58c8ff' : '#e8ecf4');
    const alive = () => (kind === 'qalqon' ? car.shield > 0 : car.mirror > 0) && !car.wreck;
    this.fx.spawn('glow', {
      x: car.x,
      y: 0.9,
      z: car.z,
      life: 1e9,
      size0: Math.max(car.length, 4.5) * 1.3,
      size1: Math.max(car.length, 4.5) * 1.3,
      bright: 2.6,
      alpha: 0.6,
      tint: col,
      fadeIn: 0.15,
      fadeOut: 1e-6,
      follow: (p) => {
        p.x = car.x;
        p.z = car.z;
        p.y = 0.9 + (car.air?.y ?? 0);
        p.alpha = 0.5 + 0.18 * Math.sin(p.age * 9);
        if (!alive()) p.dead = true;
      },
    });
    this.fx.spawn('ring', {
      x: car.x,
      y: 0.08,
      z: car.z,
      life: 1e9,
      size0: Math.max(car.length, 4.5) * 1.6,
      size1: Math.max(car.length, 4.5) * 1.6,
      bright: 1.8,
      alpha: 0.55,
      rot: 0,
      tint: col,
      fadeIn: 0.15,
      fadeOut: 1e-6,
      follow: (p) => {
        p.x = car.x;
        p.z = car.z;
        p.rot = -car.heading;
        if (!alive()) p.dead = true;
      },
    });
    const hum = this.sfx.loop('arc_loop', car.x, 1, car.z, { gain: car.isPlayer ? 0.12 : 0.18, near: 4 });
    const watch = { t: 0 };
    const tick = () => {
      if (!alive()) {
        hum?.stop();
        return false;
      }
      hum?.set(car.x, 1, car.z);
      if (Math.random() < 0.35) this.fx.spawn(Math.random() < 0.5 ? 'arc' : 'arc_b', { x: car.x + rand(-1.4, 1.4), y: rand(0.4, 1.6) + (car.air?.y ?? 0), z: car.z + rand(-2.2, 2.2), life: 0.09, size0: 1.8, size1: 2.4, bright: 3.5, tint: col, fadeIn: 0.01 });
      return true;
    };
    this._auras = (this._auras ?? []).concat([{ tick, watch }]);
  }

  /**
   * A blast lights what is round it for a moment (two lights, the older one reused). Measured on
   * a wreck 27 m ahead: at 2400 cd the light flooded the road, the fence and the car into a milky
   * veil; about 400 cd per unit of size lights them orange and keeps the fireball readable.
   */
  flash(x, y, z, s = 1) {
    const slot = this.lights.reduce((a, b) => (a.t <= b.t ? a : b));
    slot.t0 = slot.t = 0.3 * Math.sqrt(s);
    slot.max = FLASH * s;
    slot.light.position.set(x, y, z);
  }

  _flashes(dt) {
    for (const l of this.lights) {
      l.t = Math.max(0, l.t - dt);
      l.light.intensity = l.t > 0 ? (l.max ?? 0) * (l.t / l.t0) ** 2 : 0;
    }
    this._auras = (this._auras ?? []).filter((a) => a.tick());
  }

  // --- pods ----------------------------------------------------------------------------------------

  _podsTurn(dt) {
    if (!this.rules.weapons) return;
    this._podClock = (this._podClock ?? 0) + dt;
    for (const p of this.pods) {
      if (!p.active) {
        p.back -= dt;
        if (p.back <= 0) this._podOn(p, true);
        continue;
      }
      const bob = Math.sin(this._podClock * 2.2 + p.phase) * 0.15;
      p.mesh.position.y = 0.5 + bob;
      p.mesh.rotation.y += dt * 1.6;
      p.icon.position.y = 2.95 + bob;
    }
  }

  _pickups() {
    if (!this.rules.weapons) return;
    for (const p of this.pods) {
      if (!p.active) continue;
      for (const car of this._cars) {
        if (car.wreck || car.local === false) continue;
        if (Math.hypot(car.x - p.x, car.z - p.z) > 2.9) continue;
        const free = car.weapons.indexOf(null);
        if (free < 0) continue;
        car.weapons[free] = p.id;
        this._podOn(p, false);
        p.back = POD_BACK;
        this.net?.pod(this.pods.indexOf(p), car);
        this.fx.spawn('burst', { x: p.x, y: 1.3, z: p.z, life: 0.25, size0: 2.5, size1: 6, bright: 3, tint: new Color(ARSENAL[p.id].color) });
        if (car.isPlayer) {
          this.sfx.near(['pickup_a', 'pickup_b'], { gain: 0.7 });
          this.hud.weapons(car.weapons);
        } else {
          this.sfx.play('pickup_a', p.x, 1, p.z, { gain: 0.35 });
        }
        break;
      }
    }
  }

  /** A pod taken in another game: gone here too, back at the same time. */
  podTaken(k) {
    const p = this.pods[k];
    if (!p?.active) return;
    this._podOn(p, false);
    p.back = POD_BACK;
    this.fx.spawn('burst', { x: p.x, y: 1.3, z: p.z, life: 0.25, size0: 2.5, size1: 6, bright: 3, tint: new Color(ARSENAL[p.id].color) });
    this.sfx.play('pickup_a', p.x, 1, p.z, { gain: 0.35 });
  }

  // --- firing --------------------------------------------------------------------------------------

  /** The player's fire: the first weapon held, forward or back; V swaps the two. */
  playerFire(back) {
    const car = this.player;
    const state = this.race.race?.state;
    if (!this.loaded || !this.rules.weapons || this.race.paused || car.wreck || !(state === 'go' || state === 'finished')) return;
    const id = car.weapons[0];
    if (!id) return;
    car.weapons = [car.weapons[1], null];
    this.weapons.fire(car, id, back);
    this.hud.weapons(car.weapons);
  }

  playerSwap() {
    const w = this.player.weapons;
    if (!w[1]) return;
    this.player.weapons = [w[1], w[0]];
    this.hud.weapons(this.player.weapons);
  }

  _bindInput() {
    this._onKey = (e) => {
      if (!this.race.active || e.repeat) return;
      if (e.target.closest?.('input, select, textarea')) return;
      if (e.code === 'KeyX') this.playerFire(false);
      else if (e.code === 'KeyZ') this.playerFire(true);
      else if (e.code === 'KeyV') this.playerSwap();
    };
    this._onMouse = (e) => {
      if (!this.race.active || e.target.closest?.('button, a, input, select, .gfx')) return;
      if (e.button === 0) this.playerFire(false);
      else if (e.button === 2) this.playerFire(true);
    };
    this._onMenu = (e) => {
      if (this.race.active && !e.target.closest?.('input, textarea')) e.preventDefault();
    };
    this._onWheel = (e) => {
      if (this.race.active && Math.abs(e.deltaY) > 20) this.playerSwap();
    };
    window.addEventListener('keydown', this._onKey);
    window.addEventListener('mousedown', this._onMouse);
    window.addEventListener('contextmenu', this._onMenu);
    window.addEventListener('wheel', this._onWheel, { passive: true });
  }

  /** The rivals' hands: what to fire, when, at whom. */
  _ai(r, dt) {
    if (r.local === false || !this.rules.weapons || r.wreck || !(this.race.race?.state === 'go' || this.race.race?.state === 'finished')) return;
    r.think -= dt;
    if (r.think > 0) return;
    r.think = rand(0.25, 0.55);
    const w = r.weapons;
    const has = (id) => w.indexOf(id);
    const use = (k, back = false) => {
      const id = w[k];
      w[k] = null;
      if (k === 0 && w[1]) {
        w[0] = w[1];
        w[1] = null;
      }
      this.weapons.fire(r, id, back);
    };
    const inc = this.weapons.incoming(r);
    const aggr = r.spec.aggression;
    // a rocket coming: shield, mirror, or a rocket fired back at it
    if (inc && inc.d < 55) {
      for (const id of ['qalqon', 'kozgu']) if (has(id) >= 0) return use(has(id));
      if (has('lochin') >= 0 && inc.d < 35) return use(has('lochin'), true);
      if (has('tolqin') >= 0 && inc.d < 12) return use(has('tolqin'));
    }
    if (has('tamir') >= 0 && (r.health < 45 || (r.health < 85 && (r.hold ?? 0) > 6))) return use(has('tamir'));
    // others near: who is ahead, behind, beside
    const fx = Math.sin(r.heading);
    const fz = Math.cos(r.heading);
    let aheadD = Infinity;
    let aheadSide = 0;
    let behind = false;
    let close = false;
    for (const o of this._cars) {
      if (o === r || o.wreck || o.ghost > 0) continue;
      const dx = o.x - r.x;
      const dz = o.z - r.z;
      const along = dx * fx + dz * fz;
      const side = dx * fz - dz * fx;
      const d = Math.hypot(dx, dz);
      if (d < 11) close = true;
      if (along > 3 && along < aheadD && Math.abs(side) < along * 0.5) {
        aheadD = along;
        aheadSide = side;
      }
      if (along < -3 && along > -60 && Math.abs(side) < 5) behind = true;
    }
    if (has('tolqin') >= 0 && close && Math.random() < aggr) return use(has('tolqin'));
    if (has('lochin') >= 0 && aheadD < 160 && Math.random() < aggr) return use(has('lochin'));
    if (has('chaqmoq') >= 0 && aheadD < 90 && Math.abs(aheadSide) < 2.2 + aheadD * 0.04 && Math.random() < aggr) return use(has('chaqmoq'));
    if (has('tuzoq') >= 0 && behind && Math.random() < aggr * 0.7) return use(has('tuzoq'));
    if (has('shamol') >= 0) {
      // a straight ahead: little bend in the next 120 m
      const c = this.track.centre;
      let bend = 0;
      for (let k = 0; k < 120; k += 6) bend = Math.max(bend, Math.abs(c.curv[(r.i + k) % c.count]));
      if (bend < 1 / 220) return use(has('shamol'));
    }
    // holding for long: guards go up anyway (a free slot is worth more), the rest is let go
    r.hold = (r.hold ?? 0) + 0.4;
    const guard = ['qalqon', 'kozgu'].find((id) => has(id) >= 0);
    if (guard && r.hold > 7) {
      r.hold = 0;
      return use(has(guard));
    }
    if (w[0] && r.hold > (w[1] ? 5 : 9) && !['qalqon', 'kozgu', 'tamir'].includes(w[0])) {
      r.hold = 0;
      return use(0, w[0] === 'tuzoq' ? Math.random() < 0.3 : false);
    }
  }

  // --- the rivals' engines ---------------------------------------------------------------------

  async _startEngines() {
    this._enginesOn = true;
    const ctx = this.race.app.audio.ctx;
    const sounds = await this.garage.loadSounds(ctx);
    if (!this.loaded || this.disposed) return;
    this._sounds = sounds;
    for (const r of [...this.rivals, ...this.humans.values()]) this._engineFor(r);
  }

  /** A car's engine: four of its recordings across the revs, placed where the car is. */
  _engineFor(r) {
    const sounds = this._sounds;
    if (!sounds || this.engines.some((e) => e.r === r)) return;
    const ctx = this.race.app.audio.ctx;
    {
      const loops = sounds[r.spec.car];
      const voices = loops.map((l) => {
        const src = ctx.createBufferSource();
        src.buffer = l.buffer;
        src.loop = true;
        src.loopStart = l.loopStart;
        src.loopEnd = l.loopEnd;
        const g = ctx.createGain();
        g.gain.value = 0;
        src.connect(g);
        src.start(0, l.loopStart + Math.random() * (l.loopEnd - l.loopStart));
        return { src, g, rpm: l.rpm };
      });
      const pan = ctx.createPanner();
      pan.panningModel = 'equalpower';
      pan.distanceModel = 'inverse';
      pan.refDistance = 7;
      pan.maxDistance = 900;
      pan.rolloffFactor = 1.3;
      const out = ctx.createGain();
      out.gain.value = this.paused ? 0 : 0.42;
      for (const v of voices) v.g.connect(out);
      out.connect(pan).connect(this.race.app.audio.master);
      this.engines.push({ r, voices, pan, out });
    }
  }

  _engines() {
    const ctx = this.race.app.audio?.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const e of this.engines) {
      const r = e.r;
      // a gearbox in the mind: rpm climbs through each gear's band of speed
      const v = Math.abs(r.speed);
      const bands = [0, 13, 23, 33, 44, 56, 70, 99];
      let g = 0;
      while (g < bands.length - 2 && v > bands[g + 1]) g++;
      const f = Math.min(1, (v - bands[g]) / (bands[g + 1] - bands[g]));
      // a friend's car: its engine's own revs, sent with its place; the AI's from the speed
      const rpm = r.wreck ? 900 : r.netRpm > 0 ? Math.max(2400, r.netRpm) : 2800 + 4000 * f;
      const live = this._live?.has(r) ? 1 : 0;
      const load = (r.lastA ?? 0) > 0.3 ? 1 : 0.55;
      // Four real loops across the band: each plays within about 12 % of its recorded speed (two
      // loops stretched over the band had pitched the engines to 0.75x and 1.4x, a smeared
      // drone). Neighbours cross-fade at equal power, like the player's engine.
      const vs = e.voices;
      let i = 0;
      while (i < vs.length - 2 && rpm >= vs[i + 1].rpm) i++;
      const x = Math.min(1, Math.max(0, (rpm - vs[i].rpm) / (vs[i + 1].rpm - vs[i].rpm)));
      vs.forEach((voice, k) => {
        const w = k === i ? Math.cos((x * Math.PI) / 2) : k === i + 1 ? Math.sin((x * Math.PI) / 2) : 0;
        voice.g.gain.setTargetAtTime(w * load * (r.wreck ? 0 : 1) * live, now, 0.05);
        voice.src.playbackRate.setTargetAtTime(Math.max(0.7, Math.min(1.3, rpm / voice.rpm)), now, 0.04);
      });
      if (e.pan.positionX) {
        e.pan.positionX.value = r.x;
        e.pan.positionY.value = 0.6;
        e.pan.positionZ.value = r.z;
      } else e.pan.setPosition(r.x, 0.6, r.z);
    }
  }

  // --- the screen ----------------------------------------------------------------------------------

  _screen() {
    const p = this.player;
    const all = this._cars;
    // once home, the place is the finishing order (nobody can pass a car that has stopped racing)
    const place = p.finishTime != null ? 1 + all.filter((o) => o !== p && o.finishTime != null && o.finishTime < p.finishTime).length : 1 + all.filter((o) => o !== p && o.progress > p.progress).length;
    this.place = place;
    this.hud.position(place, all.length);
    this.hud.health(p.health, p.shield, p.mirror);
    const inc = this.weapons.incoming(p);
    this.hud.warning(inc ? inc.d : null);
  }

  warn() {
    this.sfx.near('mine_beep', { gain: 0.5 });
  }

  _feed(from, target, kind, blocked) {
    if (!from || !target || from === target) return;
    if (!from.isPlayer && !target.isPlayer) return; // the feed is about the player's fights
    const col = ARSENAL[kind]?.color ?? '#ffd27a';
    const a = from.isPlayer ? 'YOU' : from.name;
    const b = target.isPlayer ? 'YOU' : target.name;
    const what = blocked === 'qalqon' ? `${ARSENAL.qalqon.name} BLOCKED` : blocked === 'kozgu' ? `${ARSENAL.kozgu.name} RETURNED` : ARSENAL[kind]?.name ?? kind.toUpperCase();
    this.hud.feed(`${a} <em style="color:${col}">${what}</em> ${b}`);
  }

  dispose() {
    this.disposed = true;
    const scene = this.race.stage.scene;
    const mine = new Set(Object.values(this.fx.layers).map((l) => l.mesh));
    scene.userData.noAo = (scene.userData.noAo ?? []).filter((m) => !mine.has(m));
    window.removeEventListener('keydown', this._onKey);
    window.removeEventListener('mousedown', this._onMouse);
    window.removeEventListener('contextmenu', this._onMenu);
    window.removeEventListener('wheel', this._onWheel);
    this.weapons.clear();
    for (const e of this.engines) {
      for (const v of e.voices) v.src.stop();
      e.out.disconnect();
    }
    this.engines = [];
    for (const c of this._cars ?? []) c.wreck?.fire?.stop();
    this.sfx.stopAll();
    this.hud?.dispose();
    for (const r of this.rivals) r.dispose();
    for (const r of this.humans.values()) r.dispose();
    this.humans.clear();
    for (const p of this.pods) p.icon.material.dispose();
    for (const t of Object.values(this._icons ?? {})) t.dispose();
    this.fx.dispose();
    this.garage.dispose();
    this.group.removeFromParent();
  }
}
