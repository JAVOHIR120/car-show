// A race on a track: the same drive as the street ride (src/ride/ride.js: the car, the cameras,
// the gearbox, drift, rewind, the sounds, the display), on a race track instead of the city, with
// a start (five red lights, then out), laps timed to the thousandth, the best lap kept, and a
// warning when the car goes the wrong way, and the fight: seven rivals, weapons, wrecks (combat/).
import { HalfFloatType, Object3D, SpotLight, WebGLRenderTarget } from 'three';
import { Ride } from '../ride/ride.js';
import { Vehicle } from '../ride/vehicle.js';
import { TyreMarks } from '../ride/tyreMarks.js';
import { RouteLine } from '../ride/routeLine.js';
import { buildTrack } from './track.js';
import { Graphics } from './graphics.js';
import { SettingsPanel } from '../ui/settings.js';
import { TRACKS } from './tracks/index.js';
import { Ambience } from '../audio/ambience.js';
import { Combat } from './combat/combat.js';
import { readRecord, writeRecord } from './events.js';
import { NetRace } from '../net/netRace.js';

const ORD = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'TH' : ['TH', 'ST', 'ND', 'RD'][n % 10] ?? 'TH'}`;

const LAPS = 3;
const LAMP = 600; // candela of each headlight (see _headlights)
// the player starts in the middle of the field: in a fight there is someone ahead to chase
const PLAYER_SLOT = 4;

/** 83.456 s → "1:23.456" */
export function lapTime(s) {
  if (!Number.isFinite(s)) return '-:--.---';
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(3).padStart(6, '0')}`;
}

export class Race extends Ride {
  constructor(app, trackId = 'port') {
    super(app);
    this.trackId = trackId;
    this.def = null;
    this.laps = LAPS;
    this.race = null;
    this.ownPost = false; // the graphics settings own the finishing passes
    app.graphics ??= new Graphics(this.stage);
    this.graphics = app.graphics;
  }

  async load(onProgress) {
    if (this.city) return;
    this.def = (await TRACKS[this.trackId]()).default;
    const track = await buildTrack({
      renderer: this.stage.renderer,
      def: this.def,
      quality: this.stage.quality,
      weak: this.stage.gpuWeak,
      onProgress: (k) => onProgress?.(k * 0.8),
    });
    this.city = track;
    this.track = track;
    this.data = track.data;
    this.regions = [];
    this.tone = { exposure: this.def.exposure ?? 1, background: this.def.skyStrength ?? 1, environment: this.def.envStrength ?? 1 };
    this.postLook = this.def.post;
    this.vehicle = new Vehicle(track.index);
    this.marks = new TyreMarks(track.group);
    this.routeLine = new RouteLine(track.group);
    // the rivals, the weapons, the pods, the effects and their sounds
    this.combat = new Combat(this);
    await this.combat.load((k) => onProgress?.(0.8 + k * 0.2));
    onProgress?.(1);
  }

  enter(mapCanvas) {
    super.enter(mapCanvas);
    this._headlights(this.stage.car);
    // the game's menus have their own pause and options; the old panel only without them
    if (!this.app.frontend) this.settings ??= new SettingsPanel(this.app.hud.root, this.graphics);
    this.graphics.attach({ sun: this.track.sun, post: this.def.post });
    // the corner map's credit is the city's (OpenStreetMap); a track is drawn from its own plan
    this._mapCredit = this.app.hud.root.querySelector('#map small');
    if (this._mapCredit) this._mapCredit.hidden = true;
    this.start();
    this._warm();
  }

  /**
   * Every material the race can show, compiled while the car waits on the grid. A shader compiled
   * on first sight (a building round a bend, the first rocket or mine, a rival's near copy as it
   * closes in) stalled a frame for 100-180 ms in the Windows build.
   *
   * three compiles every mesh in the scene, hidden or not, but picks each shader's variant by the
   * render target bound at the time: with the finishing passes on, the scene is drawn into one
   * (no tone mapping, linear output), so the warm-up binds a stand-in target of that kind. The
   * weapon models, only in the scene once fired, join for the moment of the call (its traversal
   * is synchronous) and leave at once.
   */
  async _warm() {
    const { renderer, scene, camera } = this.stage;
    const target = this.stage.post ? (this._warmTarget ??= new WebGLRenderTarget(1, 1, { type: HalfFloatType })) : null;
    const extra = this.combat?.warmObjects() ?? [];
    const was = renderer.getRenderTarget();
    let compiling = null;
    try {
      for (const o of extra) scene.add(o);
      renderer.setRenderTarget(target);
      compiling = renderer.compileAsync(scene, camera);
    } finally {
      renderer.setRenderTarget(was);
      for (const o of extra) o.removeFromParent();
    }
    try {
      await compiling;
    } catch {
      /* a lost context: the shaders compile on first sight as before */
    }
  }

  /** Esc: the pause menu (the game), or the graphics panel (the old show floor). */
  toggleSettings() {
    if (this.app.frontend) this.app.frontend.pause();
    else this.settings?.toggle();
  }

  /**
   * The world stops: the car (the app skips its physics while `paused`), the clock, the field and
   * the weapons, and every sound. Paused on the grid, the lights start again from the first pair.
   */
  setPaused(on) {
    // in a room the world goes on (the others are still racing): the car only lets go of the keys
    if (this.net) {
      this.netMenu = on;
      return;
    }
    if (this.paused === on) return;
    this.paused = on;
    this.app.audio.setSuspended(on);
    const r = this.race;
    if (on && r && (r.state === 'grid' || r.state === 'lights')) {
      clearTimeout(this._lightsTimer);
      r.state = 'grid';
      r.armed = false;
      this.track.startLights.set('off');
    }
    if (!on) this.app.hud.ride.banner(null);
  }

  /** From the pause menu or the results: the grid again. */
  restart() {
    clearTimeout(this._resultsTimer);
    this.setPaused(false);
    this.start();
  }

  /** The graphics settings decide the picture's density (see graphics.js), not the ride's watch. */
  _govern() {}

  /**
   * The car's headlights: two spot lamps in front, low beams lit with the ignition. At dusk they
   * are the light the driver sees the road by. The owner (2026-12-01): «car lights tushganda
   * reflection bilan juda yorug' bo'lib ketyapti». At 2600 cd, aimed level, a white car 6 m ahead
   * burnt out and the glow veiled the screen; now LAMP cd with the physical fall-off, and dipped
   * as low beams are (the hot spot on the road about 6 m ahead, not on the bumper in front).
   */
  _headlights(car) {
    this._lamps?.forEach((l) => (l.removeFromParent(), l.target.removeFromParent(), l.dispose()));
    this._lamps = [];
    if (!car) return;
    const s = car.size;
    for (const side of [1, -1]) {
      const lamp = new SpotLight('#eef3ff', 0, 70, 0.38, 0.75, 2);
      lamp.position.set(side * s.x * 0.32, s.y * 0.45, s.z / 2 - 0.3);
      const target = new Object3D();
      target.position.set(side * s.x * 0.2, -1.6, s.z / 2 + 20);
      lamp.target = target;
      car.root.add(lamp, target);
      this._lamps.push(lamp);
    }
    this._lampsCar = car;
  }

  exit() {
    clearTimeout(this._resultsTimer);
    this.setPaused(false);
    this.graphics.detach();
    this.settings?.close();
    this._lamps?.forEach((l) => (l.removeFromParent(), l.target.removeFromParent(), l.dispose()));
    this._lamps = null;
    this.ambience?.stop();
    this.combat?.pause();
    if (this._mapCredit) this._mapCredit.hidden = false;
    clearTimeout(this._lightsTimer);
    clearInterval(this._standingsTimer);
    this._netOff();
    this.race = null;
    this.app.hud.ride.race(null);
    this.app.hud.ride.banner(null);
    super.exit();
  }

  /** To the grid, the lights, and the race from the top. */
  start() {
    const t = this.track;
    const ev = this.event ?? {};
    this.laps = ev.laps ?? LAPS;
    // a room's race (src/net): its field, its laps, its lights on the shared clock
    const room = this.app.netStart;
    this._netOff();
    this._endAt = this._endShown = null;
    clearInterval(this._standingsTimer);
    if (room && this.combat) {
      this.net = new NetRace(this, room.session, room.start);
      this.laps = room.start.laps;
      this.combat.net = this.net;
      this.combat.rules = { rivals: true, weapons: ev.weapons !== false };
      this.playerSlot = this.net.mine?.slot ?? 0;
    } else {
      if (this.combat) this.combat.rules = { rivals: ev.rivals !== false, weapons: ev.weapons !== false };
      // alone on the track: from the front of the grid
      this.playerSlot = this.combat && ev.rivals !== false ? PLAYER_SLOT : 0;
    }
    this._where(true); // the event, its laps and who with, in the corner
    clearTimeout(this._resultsTimer);
    const slot = t.slots[this.playerSlot];
    this.app.sim && (this.app.sim.speed = 0);
    this.placeCar(slot.x, slot.z, slot.heading);
    this._lastRoad = { x: slot.x, z: slot.z, heading: slot.heading };
    const best = Number(localStorage.getItem(this._bestKey()) ?? NaN);
    this.race = {
      state: 'grid', // grid → lights → go → finished
      time: 0,
      lapStart: 0,
      lap: 0, // laps completed
      lapTimes: [],
      best: Number.isFinite(best) && best > 0 ? best : Infinity,
      progress: 0, // samples driven past the start line (negative on the grid)
      index: t.startI,
      wrong: 0,
    };
    // where the car stands relative to the line
    const r = this.race;
    const near = t.nearest(slot.x, slot.z);
    r.index = near.i;
    r.progress = this._wrap(near.i - t.startI);
    t.startLights.set('off');
    clearTimeout(this._lightsTimer);
    this.app.hud.ride.banner(null);
    this.combat?.start();
    r.armed = false;
    if (this.net) {
      this.net.bind();
      // the engine runs: on the grid, and the host hears it (the lights are the host's)
      r.arm = () => {
        r.armed = true;
        this.net.ready();
      };
      this._warm(); // the friends' cars, new to this race
      return;
    }
    r.arm = () => {
      // the lights: one pair a second, then out after a moment nobody can guess
      r.armed = true;
      this._lightsTimer = setTimeout(next, 1400);
    };
    let lit = 0;
    const next = () => {
      if (this.race !== r) return;
      if (lit < 5) {
        lit++;
        r.state = 'lights';
        t.startLights.set(lit);
        this.app.audio.beep?.(false);
        this._lightsTimer = setTimeout(next, lit < 5 ? 1000 : 700 + Math.random() * 1600);
      } else {
        t.startLights.set('go');
        r.state = 'go';
        r.time = 0;
        r.lapStart = 0;
        this.app.hud.ride.banner('GO!', 900);
        this._lightsTimer = setTimeout(() => this.race === r && t.startLights.set('off'), 1800);
      }
    };
  }

  _bestKey() {
    return `race:${this.trackId}:${this.app.config?.id ?? 'car'}:best`;
  }

  _wrap(d) {
    const n = this.track.centre.count;
    return ((((d + n / 2) % n) + n) % n) - n / 2;
  }

  /** Out of a room's race: its link closed, the field back to the game's own. */
  _netOff() {
    if (!this.net) return;
    this.net.quit();
    this.net.dispose();
    this.net = null;
    this.netMenu = false;
    if (this.combat) this.combat.net = null;
  }

  /**
   * A room's start lights, on the host's clock: every game lights the same lamp at the same
   * instant and goes out at the same one; the race clock is that instant's, not this game's.
   */
  _netLights(r) {
    const net = this.net;
    const t = this.track;
    const at = net.lights;
    if (!at) {
      if (r.armed) {
        const humans = net.field.filter((e) => e.ai == null && !net.gone.has(e.id));
        const on = humans.filter((e) => net.loaded.has(e.id)).length;
        this.app.hud.ride.banner('WAITING FOR DRIVERS', 400, '', `${on}/${humans.length} on the grid`);
      }
      return;
    }
    const now = net.now();
    if (now >= at[5]) {
      r.state = 'go';
      r.goAt = at[5];
      r.time = (now - at[5]) / 1000;
      r.lapStart = 0;
      t.startLights.set('go');
      this.app.hud.ride.banner('GO!', 900);
      clearTimeout(this._lightsTimer);
      this._lightsTimer = setTimeout(() => this.race === r && t.startLights.set('off'), 1800);
      return;
    }
    let lit = 0;
    for (let k = 0; k < 5; k++) if (now >= at[k]) lit = k + 1;
    if (lit !== (r.lit ?? 0)) {
      r.lit = lit;
      if (lit) {
        r.state = 'lights';
        t.startLights.set(lit);
        this.app.hud.ride.banner(null);
        this.app.audio.beep?.(false);
      }
    }
  }

  /** The room's race time: from the shared green light. */
  netTime() {
    const r = this.race;
    if (!this.net || !r?.goAt) return r?.time ?? 0;
    return Math.max(0, (this.net.now() - r.goAt) / 1000);
  }

  /** A friend is home: the others have until `at` (host ms). */
  raceEnding(at) {
    this._endAt = at;
    this._endShown = null;
  }

  /** The host ended the race: the standings for everyone, home or not. */
  raceOver() {
    const r = this.race;
    if (!r) return;
    if (r.state !== 'finished') {
      r.state = 'finished';
      r.dnf = true;
      this.app.hud.ride.banner('RACE OVER', 2200, 'finish', 'the host ended the race');
      clearTimeout(this._resultsTimer);
      this._resultsTimer = setTimeout(() => this._results(), 1600);
    } else this.netStandings();
    const net = this.net;
    if (net?.isHost && net.s.seq === net.seq) net.s.raceDone();
  }

  /** Someone finished or left: the standings on show change. */
  netStandings() {
    if (this.app.frontend?.screen === 'results') this._results(true);
  }

  rewind() {
    if (!this.net) return super.rewind();
    // a room's clock runs on for everyone: R puts the car back on the road instead
    const ok = this.combat?.recover();
    this.app.hud.toast(ok ? 'Back on the road' : 'Back on the road again in a moment');
    return false;
  }

  /** Until the lights go out the car stays on the grid: the engine may rev, the wheels may not. */
  control(dt) {
    const r = this.race;
    // a room's race with the menu or the standings up: the car lets go and rolls to a stop
    if (this.net && (this.netMenu || r?.state === 'finished')) {
      const i = this.input;
      i.gas = i.steer = i.handbrake = 0;
      i.brake = 0.35;
    }
    // a wreck has no driver until it is back on the road
    if (this.combat?.player.wreck) {
      this.app.throttleTarget = 0;
      this.app.sim.brake = 0.4;
      return;
    }
    if (r && (r.state === 'grid' || r.state === 'lights')) {
      const sim = this.app.sim;
      if (sim.gear !== 0 && !sim.shifting) sim.shiftDown?.();
      if (sim.gear !== 0) sim.gear = 0;
      this.app.throttleTarget = sim.state === 'running' ? this.input.gas : 0;
      sim.brake = 1;
      return;
    }
    super.control(dt);
  }

  /** Drift points belong to the free ride; in a race the middle of the screen is the fight's. */
  _score() {}

  /**
   * @param {number} dt the clamped step for looks
   * @param {number} [real] the time that really passed, as the car's physics had it: the race
   *   clock and the fight run on it, so a slow frame changes neither a lap time nor the field.
   */
  afterCar(dt, real = dt) {
    super.afterCar(dt);
    if (this.paused) return;
    this.graphics.tick(dt);
    if (this._lampsCar !== this.stage.car) this._headlights(this.stage.car);
    const on = this.app.sim?.state === 'running' || this.app.sim?.state === 'starting' ? 1 : 0;
    for (const l of this._lamps ?? []) l.intensity += (on * LAMP - l.intensity) * Math.min(1, dt * 8);
    // the track's own sound, once there is sound at all (the first click or key starts it)
    if (this.def.ambience && this.app.audio?.ctx) {
      this.ambience ??= new Ambience(this.app.audio, this.def.ambience);
      if (!this.ambience.on) this.ambience.start();
      this.ambience.update(this.vehicle.x, this.vehicle.z);
    }
    this._timing(dt, real);
    this.combat?.update(dt, real);
    if (this.net) this._netFrame();
  }

  _netFrame() {
    const net = this.net;
    net.update();
    // a friend is home: the time the others have left
    if (this._endAt && this.race?.state !== 'finished') {
      const left = Math.ceil((this._endAt - net.now()) / 1000);
      if (left !== this._endShown && left >= 0 && (this._endShown == null || left <= 10)) {
        this._endShown = left;
        this.app.hud.ride.banner(left > 10 ? 'A DRIVER IS HOME' : `${left}`, left > 10 ? 2600 : 900, 'warn', left > 10 ? `${left} seconds to finish` : 'to finish');
      }
    }
  }

  /** Laps: the distance driven past the start line, in whole laps of the centre line. */
  _timing(dt, real = dt) {
    const r = this.race;
    if (!r) return;
    const t = this.track;
    const v = this.vehicle;
    const n = t.centre.count;
    const near = t.nearest(v.x, v.z, r.index);
    const d = this._wrap(near.i - r.index);
    r.index = near.i;
    r.progress += d;
    // the lights begin once the engine runs
    const engine = this.app.sim?.state;
    if (r.state === 'grid' && !r.armed) {
      if (engine === 'running') r.arm();
      else if (engine === 'off') this.app.hud.ride.banner('START YOUR ENGINE', 400, '', 'Enter');
    }
    if (this.net && (r.state === 'grid' || r.state === 'lights')) this._netLights(r);
    const running = r.state === 'go';
    if (running) r.time = this.net ? this.netTime() : r.time + real;
    // the wrong way: going backwards along the track for more than a second
    const speed = this.app.sim?.speed ?? 0;
    r.wrong = d < 0 && speed > 3 && !this.reverse ? r.wrong + dt : Math.max(0, r.wrong - dt * 2);
    if (r.wrong > 1.2) this.app.hud.ride.banner('WRONG WAY', 300, 'warn');
    if (running) {
      const done = Math.floor(r.progress / n);
      if (done > r.lap && r.progress > 0) {
        r.lap = done;
        const lt = r.time - r.lapStart;
        r.lapStart = r.time;
        r.lapTimes.push(lt);
        const wasBest = lt < r.best;
        const delta = Number.isFinite(r.best) ? lt - r.best : null;
        if (wasBest) {
          r.best = lt;
          try {
            localStorage.setItem(this._bestKey(), String(lt));
          } catch {
            /* private mode: the best lap lives for this visit only */
          }
        }
        if (r.lap >= this.laps) {
          r.state = 'finished';
          const total = r.lapTimes.reduce((a, b) => a + b, 0);
          r.total = total;
          const rivals = (this.net || this.event?.rivals !== false) && this.combat;
          const place = rivals ? this.combat.place : null;
          this.app.hud.ride.banner(place ? `FINISHED · ${ORD(place)}` : 'FINISHED', 2600, 'finish', `${lapTime(total)} · best lap ${lapTime(Math.min(...r.lapTimes))}`);
          this.combat?.playerFinished(total);
          // a moment to see it, then the standings
          this._resultsTimer = setTimeout(() => this._results(), 2800);
        } else {
          // the gap to the best lap, as a timing screen shows it: -1.234 or +0.512
          const sign = delta === null ? '' : `${delta <= 0 ? '-' : '+'}${Math.abs(delta) < 60 ? Math.abs(delta).toFixed(3) : lapTime(Math.abs(delta))}`;
          const last = r.lap + 1 === this.laps;
          this.app.hud.ride.banner(last ? 'FINAL LAP' : `LAP ${r.lap + 1}/${this.laps}`, 2400, wasBest ? 'best' : '', `${lapTime(lt)}${sign ? `  ${sign}` : ''}${wasBest ? ' · BEST LAP' : ''}`);
        }
      }
    }
    this.app.hud.ride.race({
      lap: Math.min(this.laps, Math.max(1, r.lap + 1)),
      laps: this.laps,
      time: r.state === 'go' ? lapTime(r.time - r.lapStart) : r.state === 'finished' ? lapTime(r.lapTimes.reduce((a, b) => a + b, 0)) : lapTime(0),
      total: lapTime(r.time),
      best: Number.isFinite(r.best) ? lapTime(r.best) : '-',
      last: r.lapTimes.length ? lapTime(r.lapTimes[r.lapTimes.length - 1]) : '-',
    });
  }

  /**
   * The standings once the player is home, for the results screen: the cars already over the line
   * by their times, the rest by how far they have come, each given the time it is on course for
   * (its average speed so far over what it has left); the records kept per event and car.
   */
  _results(update = false) {
    const r = this.race;
    const ev = this.event ?? {};
    if (!r || r.state !== 'finished') return;
    if (this.net) return this._netResults(update);
    this.setPaused(true);
    const rows = this.combat ? this.combat.standings(r.time, this.laps) : [];
    const me = rows.find((x) => x.isPlayer) ?? { place: 1, time: r.total, isPlayer: true };
    me.bestLap = Math.min(...r.lapTimes);
    me.car = `${this.app.config.make} ${this.app.config.name}`;
    if (!rows.length) rows.push({ ...me, name: 'YOU' });
    const carId = this.app.config?.id;
    const was = readRecord(ev.id, carId);
    const rec = {
      place: Math.min(me.place, was?.place ?? Infinity),
      total: Math.min(me.time, was?.total ?? Infinity),
      lap: Math.min(me.bestLap, was?.lap ?? Infinity),
    };
    writeRecord(ev.id, carId, rec);
    this.app.frontend?.results({
      event: ev,
      rows,
      recordPlace: ev.rivals !== false && (!was || me.place < was.place),
      recordTime: !was || me.time < was.total,
      recordLap: !was || me.bestLap < was.lap,
    });
  }

  /**
   * A room's standings: the friends and the AI by the times they finished in, the ones still
   * racing by the time they are on course for (the table updates as they come home).
   */
  _netResults(update) {
    const r = this.race;
    const net = this.net;
    const rows = this.combat.standings(this.netTime(), this.laps);
    const me = rows.find((x) => x.isPlayer);
    if (me) {
      me.name = net.mine?.name ?? 'YOU';
      if (r.lapTimes.length) me.bestLap = Math.min(...r.lapTimes);
      if (r.dnf) me.dnf = true;
    }
    const left = rows.filter((x) => x.projected).length;
    this.app.frontend?.results({
      event: { ...(this.event ?? {}), rivals: true },
      rows,
      net: { host: net.isHost, over: net.over, left },
      update,
    });
    if (!update) {
      clearInterval(this._standingsTimer);
      // the ones still racing move up and down the table as it runs
      this._standingsTimer = setInterval(() => {
        if (this.race !== r || !this.net || this.app.frontend?.screen !== 'results') return clearInterval(this._standingsTimer);
        this._netResults(true);
      }, 1000);
    }
  }

  /** The ↻ button: in a race, back to the grid and the lights (in a room: back on the road). */
  reset() {
    if (this.net) return void this.rewind();
    this.start();
  }

  /** The street's map has no place on a race track. */
  toggleMap() {
    this.app.hud.toast('No map on a circuit: one road, keep going!');
  }

  _where(force) {
    if (!force) return;
    const ev = this.event;
    const laps = `${this.laps} lap${this.laps === 1 ? '' : 's'}`;
    if (this.net) return void this.app.hud.setWhere(this.def.name, `${ev?.kind ?? 'Race'} · ${laps} · with friends`);
    this.app.hud.setWhere(this.def.name, ev ? `${ev.kind} · ${laps} · ${ev.rivals === false ? 'solo' : '8 cars'}` : laps);
  }
}
