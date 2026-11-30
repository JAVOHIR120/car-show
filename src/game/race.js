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

const LAPS = 3;
const LAMP = 600; // candela of each headlight (see _headlights)
// the player starts in the middle of the field: in a fight there is someone ahead to chase
const PLAYER_SLOT = 4;

/** 83.456 s → "1:23.456" */
export function lapTime(s) {
  if (!Number.isFinite(s)) return '–:––.–––';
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
    this.settings ??= new SettingsPanel(this.app.hud.root, this.graphics);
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

  /** Esc: the graphics panel. */
  toggleSettings() {
    this.settings?.toggle();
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
    this.graphics.detach();
    this.settings?.close();
    this._lamps?.forEach((l) => (l.removeFromParent(), l.target.removeFromParent(), l.dispose()));
    this._lamps = null;
    this.ambience?.stop();
    this.combat?.pause();
    if (this._mapCredit) this._mapCredit.hidden = false;
    clearTimeout(this._lightsTimer);
    this.race = null;
    this.app.hud.ride.race(null);
    this.app.hud.ride.banner(null);
    super.exit();
  }

  /** To the grid, the lights, and the race from the top. */
  start() {
    const t = this.track;
    this.playerSlot = this.combat ? PLAYER_SLOT : 0;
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

  /** Until the lights go out the car stays on the grid: the engine may rev, the wheels may not. */
  control(dt) {
    const r = this.race;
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
      else if (engine === 'off') this.app.hud.ride.banner('DVIGATELNI YOQING', 400, '', 'Enter');
    }
    const running = r.state === 'go';
    if (running) r.time += real;
    // the wrong way: going backwards along the track for more than a second
    const speed = this.app.sim?.speed ?? 0;
    r.wrong = d < 0 && speed > 3 && !this.reverse ? r.wrong + dt : Math.max(0, r.wrong - dt * 2);
    if (r.wrong > 1.2) this.app.hud.ride.banner('TESKARI YO‘NALISH', 300, 'warn');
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
          const place = this.combat?.place;
          this.app.hud.ride.banner(place ? `MARRA! ${place}-O‘RIN` : 'MARRA!', 7000, 'finish', `${lapTime(total)} · eng yaxshi aylana ${lapTime(Math.min(...r.lapTimes))} · qayta boshlash: ↻`);
        } else {
          // the gap to the best lap, as a timing screen shows it: −1.234 or +0.512
          const sign = delta === null ? '' : `${delta <= 0 ? '−' : '+'}${Math.abs(delta) < 60 ? Math.abs(delta).toFixed(3) : lapTime(Math.abs(delta))}`;
          this.app.hud.ride.banner(`AYLANA ${r.lap + 1}/${this.laps}`, 2400, wasBest ? 'best' : '', `${lapTime(lt)}${sign ? `  ${sign}` : ''}${wasBest ? ' · ENG YAXSHI' : ''}`);
        }
      }
    }
    this.app.hud.ride.race({
      lap: Math.min(this.laps, Math.max(1, r.lap + 1)),
      laps: this.laps,
      time: r.state === 'go' ? lapTime(r.time - r.lapStart) : r.state === 'finished' ? lapTime(r.lapTimes.reduce((a, b) => a + b, 0)) : lapTime(0),
      total: lapTime(r.time),
      best: lapTime(r.best),
      last: r.lapTimes.length ? lapTime(r.lapTimes[r.lapTimes.length - 1]) : '–',
    });
  }

  /** The ↻ button: in a race, back to the grid and the lights. */
  reset() {
    this.start();
  }

  /** The street's map has no place on a race track. */
  toggleMap() {
    this.app.hud.toast('Poyga trassasida xarita yo‘q: yo‘l bitta, oldinga!');
  }

  _where(force) {
    if (force) this.app.hud.setWhere(this.def.name, `Qurolli poyga · ${this.laps} aylana · 8 mashina`);
  }
}
