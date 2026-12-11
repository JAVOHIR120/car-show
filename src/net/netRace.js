// A room's race on the track: each game sends where its own cars are (thirty times a second) and
// follows the others; the fight's events go out and come in (combat.js and weapons.js call the
// hooks below); the start lights run on the shared clock; the finish times are passed round and
// the host ends the race when everyone is home.
//
// A far car is drawn where it is now, not where it was: its last word (place, speed, slide, yaw)
// is run forward by the time it took to arrive (dead reckoning), and the jump to each new word is
// eased out over a few frames, so the car neither lags behind nor teleports.
import { Vector3 } from 'three';

const SEND_MS = 1000 / 30;
const HOLD = 0.35; // s: a car without news is run forward this far at most, then held
const EASE = 7; // 1/s: how fast the jump to a new word fades
const SNAP_M = 6; // a bigger jump is a jump (back on the road): no easing
const LOAD_WAIT = 30000; // ms the host waits for everyone to be on the grid
const END_WAIT = 45000; // ms the others have once the first friend is home

const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class NetRace {
  /**
   * @param {import('../game/race.js').Race} race
   * @param {import('./session.js').Session} session
   * @param {object} start the host's start message: {seq, ev, laps, field}
   */
  constructor(race, session, start) {
    this.race = race;
    this.s = session;
    this.seq = start.seq;
    this.field = start.field;
    this.laps = start.laps;
    this.me = session.me;
    this.isHost = session.isHost;
    this.mine = start.field.find((e) => e.id === session.me);
    this.cars = new Map();
    this.loaded = new Set();
    this.home = new Map(); // finish times by car id
    this.gone = new Set();
    this.lights = null; // [five lamps, go] on the host's clock
    this.endAt = null;
    this.over = false;
    this.t0 = session.now();
    this._sent = 0;
    this._said = false;
    this.tags = new Tags(race);
    this._off = session.on('race', (m) => this._in(m));
    // words of this race that came while this game was still loading the track
    const log = session.log?.seq === this.seq ? session.log : null;
    if (log) {
      for (const id of log.loaded) this.loaded.add(id);
      for (const id of log.gone) this.gone.add(id);
      this.lights = log.lights;
      if (log.end) {
        this.endAt = log.end;
        race.raceEnding?.(this.endAt);
      }
    }
  }

  get combat() {
    return this.race.combat;
  }

  now() {
    return this.s.now();
  }

  /** After the fight's grid: every car by its id. */
  bind() {
    const c = this.combat;
    this.cars.clear();
    c.player.netId = this.me;
    this.cars.set(this.me, c.player);
    for (const r of c.field) this.cars.set(r.netId, r);
    this.tags.set(c.field.filter((r) => r.human));
  }

  car(id) {
    return id == null ? null : (this.cars.get(id) ?? null);
  }

  // --- every frame -------------------------------------------------------------------------------

  update() {
    const now = this.now();
    if (now - this._sent >= SEND_MS) {
      this._sent = now;
      this._send(now);
    }
    if (this.isHost) this._host(now);
    // the host's 'over' missed (this game was loading): the room is back in its lobby
    else if (!this.over && this.s.seq === this.seq && this.s.state === 'lobby') {
      this.over = true;
      this.race.raceOver?.();
    }
    this.tags.update();
  }

  /** On the grid with the engine running: tell the host (once). */
  ready() {
    if (this._said) return;
    this._said = true;
    this.loaded.add(this.me);
    this.s.send({ t: 'loaded', seq: this.seq, car: this.me });
  }

  _host(now) {
    // the lights once everyone is on the grid (or after a wait: a game that never loads waits not)
    if (!this.lights) {
      const humans = this.field.filter((e) => e.ai == null && !this.gone.has(e.id));
      const all = humans.every((e) => this.loaded.has(e.id));
      if ((all && this.loaded.has(this.me)) || now - this.t0 > LOAD_WAIT) {
        const base = now + 1500;
        const at = [0, 1, 2, 3, 4].map((k) => base + k * 1000);
        at.push(base + 4000 + 700 + Math.random() * 1600);
        this.lights = at;
        this.s.send({ t: 'lights', seq: this.seq, at });
      }
      return;
    }
    if (this.over) return;
    // the end: everyone home, or the time after the first one runs out
    const humans = this.field.filter((e) => e.ai == null && !this.gone.has(e.id));
    const home = humans.filter((e) => this.home.has(e.id)).length;
    if (home && this.endAt == null && home < humans.length) {
      this.endAt = now + END_WAIT;
      this.s.send({ t: 'end', seq: this.seq, at: this.endAt });
      this.race.raceEnding?.(this.endAt);
    }
    if ((humans.length && home === humans.length && now - (this._lastHome ?? now) > 2500) || (this.endAt != null && now > this.endAt)) this.end();
    if (home === humans.length && this._lastHome == null) this._lastHome = now;
  }

  /** The host ends the race for everyone (all home, the time out, or the host leaves it). */
  end() {
    if (!this.isHost || this.over) return;
    this.over = true;
    this.s.send({ t: 'over', seq: this.seq });
    this.race.raceOver?.();
  }

  // --- this game's cars, out ---------------------------------------------------------------------

  _send(now) {
    const c = this.combat;
    if (!c) return;
    const mine = this._state(c.player, now);
    if (!this.isHost) {
      this.s.sendCar(mine);
      return;
    }
    const all = [mine];
    for (const r of c.field) if (r.local !== false) all.push(this._state(r, now));
    this.s.sendWorld(all);
  }

  /** A car in a row of numbers: id, time, place, heading, speeds, steering, state, pose, timers. */
  _state(car, now) {
    const p = car.isPlayer;
    const v = p ? car.v : car.vehicle;
    const sim = this.race.app.sim;
    // along the body (a handbrake turn has some of the speed across it: that is in vy)
    const sp = p ? car.speed * Math.cos(v.slide) : car.speed;
    const flags = (car.wreck ? 1 : 0) | (car.finishTime != null ? 2 : 0);
    return [
      car.netId,
      Math.round(now),
      r2(v.x),
      r2(v.z),
      r3(v.heading),
      r2(sp),
      r2(car.vy),
      r3(v.yawRate),
      r3(v.steer),
      flags,
      Math.max(0, Math.round(car.health)),
      r2(car.lift ?? 0),
      r3(car.tiltX ?? 0),
      r3(car.tiltZ ?? 0),
      Math.round(car.progress),
      r2(p ? (sim?.accel ?? 0) : (car.lastA ?? 0)),
      r2(Math.max(0, car.boost)),
      r2(Math.max(0, car.shield)),
      r2(Math.max(0, car.mirror)),
      r2(Math.max(0, car.ghost)),
      p ? Math.round(sim?.rpm ?? 0) : 0,
    ];
  }

  // --- the other games' cars, in ------------------------------------------------------------------

  _snap(c) {
    const car = this.cars.get(c[0]);
    if (!car || car.local !== false) return;
    const t = c[1];
    if (car.net && t <= car.net.t) return; // an older word, overtaken on the way
    const n = { t, x: c[2], z: c[3], h: c[4], sp: c[5], vy: c[6], yr: c[7], steer: c[8], flags: c[9], hp: c[10], lift: c[11], ax: c[12], az: c[13], prog: c[14], acc: c[15], boost: c[16], shield: c[17], mirror: c[18], ghost: c[19], rpm: c[20] };
    if (![n.x, n.z, n.h, n.sp, n.vy, n.yr].every(Number.isFinite)) return;
    const now = this.now();
    if (car.net) {
      // the picture stays where it is: the jump between the old guess and the new is eased out
      const a = predict(car.net, now);
      const b = predict(n, now);
      const e = (car.netErr ??= { x: 0, z: 0, h: 0 });
      e.x += a.x - b.x;
      e.z += a.z - b.z;
      e.h = wrap(e.h + a.h - b.h);
      if (Math.hypot(e.x, e.z) > SNAP_M || Math.abs(e.h) > 1.2) e.x = e.z = e.h = 0;
    } else car.netErr = { x: 0, z: 0, h: 0 };
    car.net = n;
    const late = Math.max(0, (now - t) / 1000);
    car.health = n.hp;
    car.boost = Math.max(0, n.boost - late);
    // a shield or a mirror this game has just seen spent stays spent until its owner's word
    if (performance.now() - (car._spent ?? 0) > 700) {
      car.shield = Math.max(0, n.shield - late);
      car.mirror = Math.max(0, n.mirror - late);
    }
    car.ghost = Math.max(0, n.ghost - late);
    car.netRpm = n.rpm;
    // back on the road by its owner's word (the 'r' event is the usual way; this catches a late one)
    if (car.wreck && !(n.flags & 1) && car.wreck.t > 1.5) this.combat.respawnedFar(car, n.hp);
  }

  /** Each step of the fight: a far car to where it is now. */
  follow(r) {
    const n = r.net;
    if (!n) return; // on its slot until its first word
    const now = this.now();
    const p = predict(n, now);
    const e = r.netErr;
    const dt = Math.min(0.1, Math.max(0, (now - (r._followed ?? now)) / 1000));
    r._followed = now;
    const k = Math.exp(-dt * EASE);
    e.x *= k;
    e.z *= k;
    e.h *= k;
    const v = r.vehicle;
    v.x = p.x + e.x;
    v.z = p.z + e.z;
    v.heading = p.h + e.h;
    v.vy = n.vy;
    v.yawRate = n.yr;
    v.steer = n.steer;
    v.lateral = Math.max(-1.6, Math.min(1.6, (n.sp * n.yr) / 9.81));
    r.speed = n.sp;
    r.lastA = n.acc;
    r.progress = n.prog;
    r.i = this.race.track.nearest(v.x, v.z, r.i).i;
  }

  // --- the fight's events, out (called by combat.js and weapons.js) ------------------------------

  fired(car, id, back, base, aim) {
    if (car.local === false) return;
    this.s.send({ t: 'fire', seq: this.seq, car: car.netId, w: id, b: back ? 1 : 0, id: base, x: r2(car.x), z: r2(car.z), h: r3(car.heading), sp: r2(car.speed), tg: aim?.netId ?? null });
  }

  shotEnd(s, splash) {
    this.s.send({ t: 'x', seq: this.seq, s: s.id, x: r2(s.x), z: r2(s.z), sp: splash, c: s.hitCar?.netId ?? null });
  }

  shotFlip(s, by) {
    this.s.send({ t: 'x', seq: this.seq, k: 'v', s: s.id, n: s.flips, c: by.netId, x: r2(s.x), z: r2(s.z) });
  }

  mineBoom(m) {
    this.s.send({ t: 'm', seq: this.seq, id: m.id });
  }

  pod(k, car) {
    if (car.local === false) return;
    this.s.send({ t: 'p', seq: this.seq, k, car: car.netId });
  }

  /** This game's car was hit by another game's car: that game shows the marker and the feed. */
  hitReport(target, from, kind, dmg, blocked, back = 0) {
    if (!from || from.local !== false || target.local === false) return;
    this.s.send({ t: 'h', seq: this.seq, to: target.netId, from: from.netId, kind, dmg: Math.round(dmg), bl: blocked, back: Math.round(back) });
  }

  wrecked(car, from, kind) {
    this.s.send({ t: 'k', seq: this.seq, car: car.netId, from: from?.netId ?? null, kind });
  }

  respawned(car) {
    this.s.send({ t: 'r', seq: this.seq, car: car.netId, hp: Math.round(car.health) });
  }

  finished(car, total, laps) {
    if (car.local === false) return;
    this.home.set(car.netId, total);
    this.s.send({ t: 'f', seq: this.seq, car: car.netId, total, laps: (laps ?? []).map(r3) });
  }

  /**
   * This game leaves the race (the menu, the results, the next race): its car goes from the
   * others' tracks. The host leaving ends the race for everyone.
   */
  quit() {
    if (!this.isHost) return void this.s.send({ t: 'quit', seq: this.seq });
    if (this.over) return;
    this.over = true;
    this.s.send({ t: 'over', seq: this.seq });
    if (this.s.seq === this.seq) this.s.raceDone();
  }

  // --- the other games' events, in ---------------------------------------------------------------

  _in(m) {
    if (m.t === 's') return this._snap(m.c);
    if (m.seq != null && m.seq !== this.seq) return; // a word from an earlier race
    const c = this.combat;
    switch (m.t) {
      case 'fire': {
        const car = this.car(m.car);
        if (car && car.local === false && !car.wreck) c.weapons.fire(car, m.w, !!m.b, m);
        return;
      }
      case 'x':
        if (m.k === 'v') c.weapons.flipShot(m, this.car(m.c));
        else c.weapons.endShot(m, this.car(m.c));
        return;
      case 'm':
        return c.weapons.boom(m.id);
      case 'p':
        return c.podTaken(m.k);
      case 'h':
        return c.reported(this.car(m.to), this.car(m.from), m.kind, m.dmg, m.bl, m.back);
      case 'k':
        return c.wreckedFar(this.car(m.car), this.car(m.from), m.kind);
      case 'r':
        return c.respawnedFar(this.car(m.car), Number.isFinite(m.hp) ? m.hp : 100);
      case 'f': {
        const car = this.car(m.car);
        if (car && car.local === false) {
          car.finishTime = m.total;
          car.lapTimes = Array.isArray(m.laps) ? m.laps : [];
        }
        this.home.set(m.car, m.total);
        this.race.netStandings?.();
        return;
      }
      case 'loaded':
        this.loaded.add(m.car);
        return;
      case 'lights':
        this.lights = m.at;
        return;
      case 'end':
        this.endAt = m.at;
        this.race.raceEnding?.(m.at);
        return;
      case 'over':
        this.over = true;
        this.race.raceOver?.();
        return;
      case 'quit': {
        this.gone.add(m.car);
        if (m.car === this.me) return;
        const car = this.cars.get(m.car);
        this.cars.delete(m.car);
        if (car?.human) {
          c.dropHuman(m.car);
          this.tags.set(c.field.filter((r) => r.human));
        } else if (car && car.local === false) {
          // the AI of a host that left: it stops where it was
          car.net = null;
        }
        this.race.netStandings?.();
        return;
      }
      default:
    }
  }

  dispose() {
    this._off?.();
    this._off = null;
    this.tags.dispose();
  }
}

/** Where a car is at `now` (host ms), run forward from its word along its arc. */
function predict(n, now) {
  const dt = Math.min(HOLD, Math.max(0, (now - n.t) / 1000));
  const hm = n.h + n.yr * dt * 0.5;
  const fx = Math.sin(hm);
  const fz = Math.cos(hm);
  return {
    x: n.x + (fx * n.sp + fz * n.vy) * dt,
    z: n.z + (fz * n.sp - fx * n.vy) * dt,
    h: n.h + n.yr * dt,
  };
}

/**
 * The friends' names over their cars, as the genre shows its rivals: small capitals in their
 * paint's colour, fading with distance, gone behind the camera. Page text, sharp at any size.
 */
class Tags {
  constructor(race) {
    this.race = race;
    this.root = document.createElement('div');
    this.root.className = 'net-tags';
    this.root.setAttribute('aria-hidden', 'true');
    document.getElementById('ui')?.append(this.root);
    this.list = [];
  }

  set(cars) {
    this.root.replaceChildren();
    this.list = cars.map((car) => {
      const el = document.createElement('div');
      el.className = 'net-tag';
      el.style.setProperty('--c', car.spec.paint);
      el.innerHTML = '<b></b><i></i>';
      el.firstChild.textContent = car.name;
      this.root.append(el);
      return { car, el, shown: null, hp: null };
    });
  }

  update() {
    const stage = this.race.stage;
    const cam = stage.camera;
    const canvas = stage.renderer?.domElement;
    if (!cam || !canvas) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    for (const t of this.list) {
      const c = t.car;
      _p.set(c.x, (c.air?.y ?? 0) + 1.95, c.z);
      const d = cam.position.distanceTo(_p);
      _p.project(cam);
      const on = c.root.visible && _p.z < 1 && d < 220 && Math.abs(_p.x) < 1.1 && Math.abs(_p.y) < 1.1;
      if (on !== t.shown) {
        t.el.style.display = on ? '' : 'none';
        t.shown = on;
      }
      if (!on) continue;
      const a = d < 25 ? 1 : Math.max(0, 1 - (d - 25) / 195);
      t.el.style.transform = `translate(${((_p.x + 1) / 2) * w}px, ${((1 - _p.y) / 2) * h}px) translate(-50%, -100%)`;
      t.el.style.opacity = (c.wreck ? 0.45 : 1) * (0.35 + 0.65 * a);
      const hp = Math.round(c.health);
      if (hp !== t.hp) {
        t.hp = hp;
        t.el.lastChild.style.transform = `scaleX(${Math.max(0, hp) / 100})`;
      }
    }
  }

  dispose() {
    this.root.remove();
    this.list = [];
  }
}

const _p = new Vector3();
