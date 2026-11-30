// A race on a track: the same drive as the street ride (src/ride/ride.js: the car, the cameras,
// the gearbox, drift, rewind, the sounds, the display), on a race track instead of the city, with
// a start (five red lights, then out), laps timed to the thousandth, the best lap kept, and a
// warning when the car goes the wrong way.
import { Object3D, SpotLight } from 'three';
import { Ride } from '../ride/ride.js';
import { Vehicle } from '../ride/vehicle.js';
import { TyreMarks } from '../ride/tyreMarks.js';
import { RouteLine } from '../ride/routeLine.js';
import { buildTrack } from './track.js';
import { Graphics } from './graphics.js';
import { SettingsPanel } from '../ui/settings.js';
import { TRACKS } from './tracks/index.js';
import { Ambience } from '../audio/ambience.js';

const LAPS = 3;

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
      onProgress,
    });
    this.city = track;
    this.track = track;
    this.data = track.data;
    this.regions = [];
    this.look = { exposure: this.def.exposure ?? 1, background: this.def.skyStrength ?? 1, environment: this.def.envStrength ?? 1 };
    this.postLook = this.def.post;
    this.vehicle = new Vehicle(track.index);
    this.marks = new TyreMarks(track.group);
    this.routeLine = new RouteLine(track.group);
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
  }

  /** Esc: the graphics panel. */
  toggleSettings() {
    this.settings?.toggle();
  }

  /** The graphics settings decide the picture's density (see graphics.js), not the ride's watch. */
  _govern() {}

  /**
   * The car's headlights: two spot lamps in front, low beams (dipped a little, a broad soft
   * edge), lit with the ignition. At dusk they are the light the driver sees the road by.
   */
  _headlights(car) {
    this._lamps?.forEach((l) => (l.removeFromParent(), l.target.removeFromParent(), l.dispose()));
    this._lamps = [];
    if (!car) return;
    const s = car.size;
    for (const side of [1, -1]) {
      const lamp = new SpotLight('#eef3ff', 0, 140, 0.44, 0.6, 1.7);
      lamp.position.set(side * s.x * 0.32, s.y * 0.45, s.z / 2 - 0.3);
      const target = new Object3D();
      target.position.set(side * s.x * 0.2, -0.4, s.z / 2 + 30);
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
    const slot = t.slots[0];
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

  afterCar(dt) {
    super.afterCar(dt);
    this.graphics.tick(dt);
    if (this._lampsCar !== this.stage.car) this._headlights(this.stage.car);
    const on = this.app.sim?.state === 'running' || this.app.sim?.state === 'starting' ? 1 : 0;
    for (const l of this._lamps ?? []) l.intensity += (on * 2600 - l.intensity) * Math.min(1, dt * 8);
    // the track's own sound, once there is sound at all (the first click or key starts it)
    if (this.def.ambience && this.app.audio?.ctx) {
      this.ambience ??= new Ambience(this.app.audio, this.def.ambience);
      if (!this.ambience.on) this.ambience.start();
      this.ambience.update(this.vehicle.x, this.vehicle.z);
    }
    this._timing(dt);
  }

  /** Laps: the distance driven past the start line, in whole laps of the centre line. */
  _timing(dt) {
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
    if (running) r.time += dt;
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
          this.app.hud.ride.banner(`MARRA! ${lapTime(total)}`, 6000, 'finish', `Eng yaxshi aylana ${lapTime(Math.min(...r.lapTimes))} · qayta boshlash: ↻`);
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
    if (force) this.app.hud.setWhere(this.def.name, `Vaqtga poyga · ${this.laps} aylana`);
  }
}
