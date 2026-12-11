// The arsenal: eight weapons of our own (docs/game/02-weapons.md), what each does when fired
// forward or back, and the shots in flight: homing rockets, electric bolts, mines on the road.
// Rockets and mines are downloaded models (CREDITS.md); their fire, smoke and sparks are the
// effects' pictures; their sounds are recordings (sfx.js).
//
// In a room of friends (src/net) a weapon fired in one game is fired in all of them (the car's
// place and heading at the trigger go with it), so every screen has the same rockets, bolts and
// mines, each with its own id. Whichever game first sees one end (a car, a wall, another shot, a
// mirror) tells the others, and the shot ends there too: it ends once, the same way, everywhere.
import { Color, Group, Vector3 } from 'three';

export const ARSENAL = {
  lochin: { name: 'HAWK', color: '#ff5a2a', hint: 'Homing rocket', back: 'backward: flies straight' },
  chaqmoq: { name: 'SPARK', color: '#3fa9ff', hint: 'Three electric bolts', back: 'fires backward too' },
  tolqin: { name: 'SURGE', color: '#a879ff', hint: 'A shock wave all round' },
  tuzoq: { name: 'SNARE', color: '#ffc21a', hint: 'A mine behind you', back: 'Z: thrown ahead' },
  shamol: { name: 'GUST', color: '#2ee6c8', hint: 'Boost' },
  qalqon: { name: 'AEGIS', color: '#58c8ff', hint: 'Takes one hit' },
  tamir: { name: 'PATCH', color: '#4fe36b', hint: 'Health +50' },
  kozgu: { name: 'MIRROR', color: '#e8ecf4', hint: 'Sends one hit back' },
};
export const WEAPON_IDS = Object.keys(ARSENAL);

const rand = (a, b) => a + Math.random() * (b - a);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class Weapons {
  /** @param {import('./combat.js').Combat} combat */
  constructor(combat) {
    this.c = combat;
    this.shots = [];
    this.mines = [];
    this.timers = [];
    this.group = new Group();
    combat.group.add(this.group);
    this._seq = 0; // this game's shots, for their ids in a room
    this._gone = new Set(); // ids ended in another game before they were fired here (late bolts)
  }

  /** The closest car ahead of `car` within the cone and range, by distance. */
  target(car, cone = 0.55, range = 160) {
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    let best = null;
    let bd = Infinity;
    for (const o of this.c.cars) {
      if (o === car || o.wreck || o.ghost > 0) continue;
      const dx = o.x - car.x;
      const dz = o.z - car.z;
      const d = Math.hypot(dx, dz);
      if (d < 3 || d > range) continue;
      const cos = (dx * fx + dz * fz) / d;
      if (cos < Math.cos(cone)) continue;
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  /**
   * Use the weapon `id` held by `car`, forward or back.
   * @param {object} [msg] fired in another game: where the car was, its target, the shots' id
   */
  fire(car, id, back = false, msg = null) {
    const c = this.c;
    const net = c.net;
    // the car as its own game had it at the trigger (a far car's place here is a guess)
    const at = msg ? { x: msg.x, z: msg.z, heading: msg.h, speed: msg.sp } : car;
    const base = msg ? msg.id : net ? `${car.netId}.${++this._seq}` : null;
    const fx = Math.sin(at.heading);
    const fz = Math.cos(at.heading);
    const S = c.sfx;
    let aim = null;
    switch (id) {
      case 'lochin': {
        const sign = back ? -1 : 1;
        aim = back ? null : msg ? net?.car(msg.tg) ?? null : this.target(car);
        const shot = {
          kind: 'missile',
          id: base && `${base}.0`,
          owner: car,
          x: at.x + fx * sign * (car.length / 2 + 1.2),
          z: at.z + fz * sign * (car.length / 2 + 1.2),
          y: 1.05,
          heading: back ? at.heading + Math.PI : at.heading,
          speed: back ? 55 : Math.max(at.speed + 30, 88),
          target: aim,
          life: back ? 1.6 : 5,
          age: 0,
          back,
          puff: 0,
        };
        shot.mesh = c.makeMissile();
        this.group.add(shot.mesh);
        shot.sound = S.play('missile_fly', shot.x, shot.y, shot.z, { gain: 0.9, near: 8 });
        S.play(['missile_launch', 'missile_launch_b'], shot.x, 1, shot.z, { gain: 1.1, near: 8 });
        c.fx.spawn('muzzle', { x: shot.x, y: 1.1, z: shot.z, life: 0.12, size0: 2.5, size1: 3.5, bright: 3, tint: new Color('#ffb070') });
        if (shot.target?.isPlayer) c.warn('lochin');
        this.shots.push(shot);
        break;
      }
      case 'chaqmoq': {
        for (let k = 0; k < 3; k++) {
          this.later(k * 0.14, () => {
            if (car.wreck) return;
            const hx = Math.sin(car.heading);
            const hz = Math.cos(car.heading);
            const sign = back ? -1 : 1;
            const heading = (back ? car.heading + Math.PI : car.heading) + rand(-0.012, 0.012);
            const sid = base && `${base}.${k}`;
            if (sid && this._gone.has(sid)) return; // it already struck in another game
            const shot = {
              kind: 'bolt',
              id: sid,
              owner: car,
              x: car.x + hx * sign * (car.length / 2 + 0.8),
              z: car.z + hz * sign * (car.length / 2 + 0.8),
              y: 0.95,
              heading,
              speed: 150 + Math.max(0, car.speed) * (back ? -0.5 : 1),
              life: 0.9,
              age: 0,
            };
            S.play(['bolt_shot', 'bolt_shot_b'], shot.x, 1, shot.z, { gain: 0.8, near: 7 });
            c.fx.spawn('muzzle', { x: shot.x, y: 1, z: shot.z, life: 0.08, size0: 1.8, size1: 2.4, bright: 3, tint: new Color('#8fd0ff') });
            shot.glow = c.fx.spawn('glow', { x: shot.x, y: shot.y, z: shot.z, life: 2, size0: 1.5, size1: 1.5, bright: 3.4, tint: new Color('#64b8ff'), fadeIn: 0.01 });
            this.shots.push(shot);
          });
        }
        break;
      }
      case 'tolqin': {
        const R = 15;
        c.fx.shockwave(at.x, at.z, R);
        S.play(['pulse_blast', 'pulse_blast_b'], at.x, 1, at.z, { gain: 1.2, near: 10 });
        S.play('shock', at.x, 1, at.z, { gain: 0.7, near: 10 });
        // every game strikes its own cars in the ring (hit() leaves the others to their games)
        for (const o of c.cars) {
          if (o === car || o.wreck || o.ghost > 0) continue;
          const dx = o.x - at.x;
          const dz = o.z - at.z;
          const d = Math.hypot(dx, dz);
          if (d > R) continue;
          const k = 1 - d / R;
          const nx = dx / Math.max(d, 0.1);
          const nz = dz / Math.max(d, 0.1);
          c.hit(o, 8 + 12 * k, car, 'tolqin', { push: [nx * (10 + 12 * k), nz * (10 + 12 * k)], kick: rand(-1.6, 1.6) * k, hop: 1.5 * k, x: o.x, z: o.z });
        }
        // shots in the ring fall out of the air (in every game alike: nothing to tell)
        for (const s of this.shots) {
          if (s.owner === car || s.dead) continue;
          if (Math.hypot(s.x - at.x, s.z - at.z) < R) this.explode(s, 0.5, false, true);
        }
        break;
      }
      case 'tuzoq': {
        const throwIt = back; // Z throws it forward
        const mine = {
          id: base && `${base}.0`,
          owner: car,
          x: at.x - fx * (car.length / 2 + 1.5),
          z: at.z - fz * (car.length / 2 + 1.5),
          y: 0.05,
          armed: -0.6,
          age: 0,
          blink: 0,
          life: 90,
        };
        if (throwIt) {
          mine.x = at.x + fx * 3;
          mine.z = at.z + fz * 3;
          mine.fly = { t: 0, T: 0.7, x0: mine.x, z0: mine.z, x1: at.x + fx * (45 + at.speed * 0.6), z1: at.z + fz * (45 + at.speed * 0.6) };
        }
        mine.mesh = c.makeMine();
        mine.mesh.position.set(mine.x, mine.y, mine.z);
        mine.mesh.rotation.y = rand(0, 6.28);
        this.group.add(mine.mesh);
        mine.light = c.fx.spawn('flare', { x: mine.x, y: 0.35, z: mine.z, life: 9999, size0: 0.9, size1: 0.9, bright: 4, tint: new Color('#ff2a1a'), alpha: 0, fadeIn: 0.01, fadeOut: 0.0001 });
        S.play('mine_place', mine.x, 0.5, mine.z, { gain: 0.9 });
        this.mines.push(mine);
        if (this.mines.length > 14) this.detonate(this.mines[0], false, true);
        break;
      }
      case 'shamol': {
        car.boost = 2.6;
        S.play('boost', car.x, 1, car.z, { gain: 1.0, near: 8 });
        break;
      }
      case 'qalqon': {
        car.shield = 7;
        S.play('shield', car.x, 1, car.z, { gain: 0.9, near: 7 });
        c.aura(car, 'qalqon');
        break;
      }
      case 'tamir': {
        car.health = Math.min(100, car.health + 50);
        S.play('repair', car.x, 1, car.z, { gain: 0.9, near: 7 });
        for (let i = 0; i < 16; i++) {
          c.fx.spawn('glow', { x: car.x + rand(-1.4, 1.4), y: rand(0.2, 1.2), z: car.z + rand(-2, 2), vy: rand(1.5, 3), life: rand(0.6, 1.1), size0: 0.9, size1: 0.2, bright: 3, tint: new Color('#5dff85'), follow: null });
        }
        break;
      }
      case 'kozgu': {
        car.mirror = 6;
        S.play('reflect', car.x, 1, car.z, { gain: 0.9, near: 7 });
        c.aura(car, 'kozgu');
        break;
      }
    }
    if (!msg) net?.fired(car, id, back, base, aim);
  }

  /** Run `fn` after `t` seconds of game time. */
  later(t, fn) {
    if (t <= 0) fn();
    else this.timers.push({ t, fn });
  }

  /**
   * A rocket or a bolt ends: a blast (with damage around it) or a spark.
   * @param {boolean} [quiet] ended the same way in every game (nothing to tell the room)
   */
  explode(s, splash = 1, damage = true, quiet = false) {
    if (s.dead) return;
    s.dead = true;
    const c = this.c;
    if (!quiet && !s.netEnd && s.id) c.net?.shotEnd(s, splash);
    if (s.kind === 'missile') {
      c.fx.explosion(s.x, 0, s.z, 0.75 + 0.25 * splash);
      c.flash(s.x, 1.5, s.z, 1);
      c.sfx.play(['explosion_large', 'explosion_med', 'explosion_whoosh'], s.x, 1, s.z, { gain: 1.25, near: 14, far: 1500 });
      if (damage) {
        for (const o of c.cars) {
          if (o.wreck || o.ghost > 0 || o === s.hitCar) continue;
          const d = Math.hypot(o.x - s.x, o.z - s.z);
          // the blast is the rocket's too: the feed and the marker name it Lochin
          if (d < 5.5) c.hit(o, 14 * (1 - d / 5.5), s.owner, 'lochin', { push: [((o.x - s.x) / Math.max(d, 0.1)) * 6, ((o.z - s.z) / Math.max(d, 0.1)) * 6], x: o.x, z: o.z });
        }
      }
      s.mesh?.removeFromParent();
      s.sound?.set(s.x, 1, s.z);
    } else if (s.kind === 'bolt') {
      c.fx.zap(s.x, s.y, s.z, 0.8);
      c.sfx.play(['bolt_hit', 'bolt_hit_b'], s.x, 1, s.z, { gain: 0.8, near: 7 });
      if (s.glow) s.glow.dead = true;
    }
  }

  detonate(m, damage = true, quiet = false) {
    if (m.dead) return;
    m.dead = true;
    const c = this.c;
    if (!quiet && !m.netEnd && m.id) c.net?.mineBoom(m);
    c.fx.explosion(m.x, 0, m.z, 0.85);
    c.flash(m.x, 1.2, m.z, 1);
    c.sfx.play(['mine_explosion', 'explosion_short', 'explosion_med'], m.x, 0.5, m.z, { gain: 1.3, near: 14, far: 1500 });
    m.mesh.removeFromParent();
    if (m.light) m.light.dead = true;
    if (damage) {
      for (const o of c.cars) {
        if (o.wreck || o.ghost > 0) continue;
        const d = Math.hypot(o.x - m.x, o.z - m.z);
        if (d < 4.5) c.hit(o, d < 3.6 ? 30 : 12, m.owner, 'tuzoq', { hop: 6, spin: rand(-3, 3), slow: 0.45, x: o.x, z: o.z });
      }
    }
  }

  update(dt) {
    const c = this.c;
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const t = this.timers[i];
      t.t -= dt;
      if (t.t <= 0) {
        this.timers.splice(i, 1);
        t.fn();
      }
    }
    const tr = c.track;
    const cn = tr.centre;
    for (const s of this.shots) {
      if (s.dead) continue;
      s.age += dt;
      if (s.kind === 'missile') {
        // a target alive: home on it; else follow the road ahead (rockets turn with the track)
        let tx;
        let tz;
        const tgt = s.target && !s.target.wreck && s.target.ghost <= 0 ? s.target : null;
        const near = tr.nearest(s.x, s.z, s.i ?? -1);
        s.i = near.i;
        if (tgt && Math.hypot(tgt.x - s.x, tgt.z - s.z) < 45) {
          tx = tgt.x + Math.sin(tgt.heading) * tgt.speed * 0.1;
          tz = tgt.z + Math.cos(tgt.heading) * tgt.speed * 0.1;
        } else if (!s.back) {
          const j = (near.i + Math.round(14 + s.speed * 0.25)) % cn.count;
          // toward the target's side of the road when there is one
          let off = 0;
          if (tgt) {
            const k = tr.nearest(tgt.x, tgt.z, tgt.i ?? -1).i;
            off = cn.nx[k] * (tgt.x - cn.x[k]) + cn.nz[k] * (tgt.z - cn.z[k]);
          }
          tx = cn.x[j] + cn.nx[j] * off;
          tz = cn.z[j] + cn.nz[j] * off;
        }
        if (tx !== undefined) {
          const want = Math.atan2(tx - s.x, tz - s.z);
          const close = tgt ? Math.hypot(tgt.x - s.x, tgt.z - s.z) : 99;
          const rate = close < 25 ? 4.2 : 2.8;
          const turn = Math.max(-rate * dt, Math.min(rate * dt, wrap(want - s.heading)));
          s.heading += turn;
        }
        s.x += Math.sin(s.heading) * s.speed * dt;
        s.z += Math.cos(s.heading) * s.speed * dt;
        // a rocket keeps to the road: near a barrier it is turned back along the track
        if (!s.back) {
          const k = tr.nearest(s.x, s.z, s.i).i;
          const off = cn.nx[k] * (s.x - cn.x[k]) + cn.nz[k] * (s.z - cn.z[k]);
          const lim = cn.w[k] / 2 + 0.6;
          if (Math.abs(off) > lim) {
            const back = off - Math.sign(off) * lim;
            s.x -= cn.nx[k] * back;
            s.z -= cn.nz[k] * back;
            const along = Math.atan2(cn.tx[k], cn.tz[k]);
            const fwd = Math.cos(s.heading - along) >= 0 ? along : along + Math.PI;
            s.heading += wrap(fwd - s.heading) * Math.min(1, dt * 10);
          }
        }
        s.mesh.position.set(s.x, s.y + Math.sin(s.age * 18) * 0.03, s.z);
        s.mesh.rotation.set(0, s.heading, Math.sin(s.age * 9) * 0.15);
        s.sound?.set(s.x, s.y, s.z);
        // its motor: a hot glow and smoke behind
        s.puff -= dt;
        if (s.puff <= 0) {
          s.puff = 0.034;
          const bx = s.x - Math.sin(s.heading) * 1.3;
          const bz = s.z - Math.cos(s.heading) * 1.3;
          c.fx.trail(bx, s.y, bz);
          c.fx.spawn('fireball', { x: bx, y: s.y, z: bz, life: 0.12, size0: 1.1, size1: 0.6, bright: 2.5, frame0: Math.floor(Math.random() * 20) });
          c.fx.spawn('glow', { x: bx, y: s.y, z: bz, life: 0.06, size0: 2.2, size1: 2.2, bright: 2.5, tint: new Color('#ff9a4a') });
        }
        // hits: a car, another shot, a wall, or out of fuel
        for (const o of c.cars) {
          if (o.wreck || o.ghost > 0) continue;
          if (o === s.owner && s.age < 1.2) continue;
          if (Math.hypot(o.x - s.x, o.z - s.z) < 2.3) {
            this._strike(s, o);
            break;
          }
        }
        if (!s.dead) {
          for (const o of this.shots) {
            if (o === s || o.dead || o.owner === s.owner) continue;
            if (Math.hypot(o.x - s.x, o.z - s.z) < 2.2) {
              this.explode(o, 0.6);
              this.explode(s, 0.6);
              break;
            }
          }
        }
        // clearance: < 0 on the road, > 0 past the barriers' foot
        if (!s.dead && ((s.back && tr.clearance(s.x, s.z) > -0.4) || s.age > s.life)) this.explode(s, 0.8);
      } else if (s.kind === 'bolt') {
        s.x += Math.sin(s.heading) * s.speed * dt;
        s.z += Math.cos(s.heading) * s.speed * dt;
        if (s.glow) {
          s.glow.x = s.x;
          s.glow.y = s.y;
          s.glow.z = s.z;
        }
        if (Math.random() < 0.5) c.fx.spawn(Math.random() < 0.5 ? 'arc' : 'arc_b', { x: s.x, y: s.y, z: s.z, life: 0.05, size0: 1.1, size1: 1.5, bright: 3.5, tint: new Color('#9fd4ff'), fadeIn: 0.01 });
        // the bolt's streak, laid along its flight on the screen
        const dir = { x: Math.sin(s.heading), z: Math.cos(s.heading) };
        c.fx.spawn('streak', { x: s.x - dir.x * 2.2, y: s.y, z: s.z - dir.z * 2.2, life: 0.045, size0: 4.2, size1: 4.2, bright: 3.4, tint: new Color('#86ccff'), align: dir, fadeIn: 0.005 });
        for (const o of c.cars) {
          if (o === s.owner || o.wreck || o.ghost > 0) continue;
          if (Math.hypot(o.x - s.x, o.z - s.z) < 2.1) {
            this._strike(s, o);
            break;
          }
        }
        if (!s.dead && (tr.clearance(s.x, s.z) > -0.4 || s.age > s.life)) this.explode(s);
      }
    }
    this.shots = this.shots.filter((s) => !s.dead);
    // mines: thrown ones fly, then sit, arm, blink, wait
    for (const m of this.mines) {
      if (m.dead) continue;
      m.age += dt;
      if (m.fly) {
        const f = m.fly;
        f.t += dt;
        const u = Math.min(1, f.t / f.T);
        m.x = f.x0 + (f.x1 - f.x0) * u;
        m.z = f.z0 + (f.z1 - f.z0) * u;
        m.y = 0.05 + Math.sin(u * Math.PI) * 6;
        m.mesh.rotation.x += dt * 8;
        if (u >= 1) {
          m.fly = null;
          m.y = 0.05;
          m.mesh.rotation.x = 0;
          // a mine thrown over the barrier is lost
          if (tr.clearance(m.x, m.z) > 0.3) {
            m.dead = true;
            m.mesh.removeFromParent();
            if (m.light) m.light.dead = true;
            continue;
          }
          c.sfx.play('mine_place', m.x, 0.5, m.z, { gain: 0.8 });
        }
      } else {
        m.armed += dt;
      }
      m.mesh.position.set(m.x, m.y, m.z);
      if (m.light) {
        m.light.x = m.x;
        m.light.y = m.y + 0.32;
        m.light.z = m.z;
        m.blink += dt;
        m.light.alpha = m.armed > 0 ? (m.blink % 0.8 < 0.12 ? 1 : 0.08) : 0;
      }
      if (m.armed > 0 && !m.fly) {
        for (const o of c.cars) {
          if (o.wreck || o.ghost > 0) continue;
          if (o === m.owner && m.age < 2) continue;
          if (Math.hypot(o.x - m.x, o.z - m.z) < 3.6) {
            this.detonate(m);
            break;
          }
        }
      }
      if (!m.dead && m.age > m.life) this.detonate(m, false, true);
    }
    this.mines = this.mines.filter((m) => !m.dead);
  }

  /** Incoming: a rocket chasing `car`, and how far it is. */
  incoming(car) {
    let best = null;
    for (const s of this.shots) {
      if (s.kind !== 'missile' || s.dead || s.target !== car) continue;
      const d = Math.hypot(s.x - car.x, s.z - car.z);
      if (!best || d < best.d) best = { shot: s, d };
    }
    return best;
  }

  /** A shot that struck a mirror turns back on whoever fired it. */
  reflect(s, from) {
    s.reflectedNow = true;
    s.flips = (s.flips ?? 0) + 1;
    if (!s.netFlip && s.id) this.c.net?.shotFlip(s, from);
    s.prevOwner = s.owner;
    s.owner = from;
    s.heading += Math.PI;
    s.age = 0;
    if (s.kind === 'missile') {
      s.target = s.prevOwner ?? null;
      s.life = 4;
    }
    s.x += Math.sin(s.heading) * 3;
    s.z += Math.cos(s.heading) * 3;
  }

  /** A shot reaches a car: the blow, then the blast (unless a mirror sent it back). */
  _strike(s, o) {
    const c = this.c;
    s.hitCar = o;
    if (s.kind === 'missile') c.hit(o, 34, s.owner, 'lochin', { hop: 7.5, spin: rand(-4.5, 4.5), slow: 0.35, x: s.x, z: s.z, shot: s });
    else c.hit(o, 12, s.owner, 'chaqmoq', { push: [Math.sin(s.heading) * 7, Math.cos(s.heading) * 7], kick: rand(-0.9, 0.9), x: s.x, z: s.z, shot: s });
    if (s.reflectedNow) s.reflectedNow = false;
    else this.explode(s, 1);
  }

  _shot(id) {
    return this.shots.find((s) => s.id === id && !s.dead) ?? null;
  }

  /**
   * Another game saw shot `m.s` end at (m.x, m.z), on car `m.c` or not. If that car is this
   * game's, it takes the blow here (its owner's word); the blast hurts this game's cars nearby.
   */
  endShot(m, car) {
    const s = this._shot(m.s);
    if (!s) {
      if (m.s) this._gone.add(m.s);
      return;
    }
    s.x = m.x;
    s.z = m.z;
    s.netEnd = true;
    if (car && car.local !== false && !car.wreck && !(car.ghost > 0) && car !== s.owner) this._strike(s, car);
    else this.explode(s, m.sp ?? 1);
    s.netEnd = false;
  }

  /** Another game's mirror sent shot `m.s` back: here too, once. */
  flipShot(m, by) {
    const s = this._shot(m.s);
    if (!s || !by || (s.flips ?? 0) >= m.n) return;
    if (by.mirror > 0) by.mirror = 0;
    s.x = m.x;
    s.z = m.z;
    s.netFlip = true;
    this.reflect(s, by);
    s.netFlip = false;
    s.reflectedNow = false;
    this.c.sfx.play('reflect', s.x, 1, s.z, { gain: 1 });
    this.c.fx.zap(s.x, 1, s.z, 1);
  }

  /** A mine went off in another game: here too, hurting this game's cars nearby. */
  boom(id) {
    const m = this.mines.find((x) => x.id === id && !x.dead);
    if (!m) {
      this._gone.add(id);
      return;
    }
    m.netEnd = true;
    this.detonate(m, true);
    m.netEnd = false;
  }

  clear() {
    for (const s of this.shots) {
      s.dead = true;
      s.mesh?.removeFromParent();
      if (s.glow) s.glow.dead = true;
    }
    for (const m of this.mines) {
      m.dead = true;
      m.mesh.removeFromParent();
      if (m.light) m.light.dead = true;
    }
    this.shots = [];
    this.mines = [];
    this.timers = [];
    this._gone.clear();
  }
}

export const _tmp = new Vector3();
