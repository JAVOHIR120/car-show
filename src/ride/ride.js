// The ride: the car leaves the show floor and drives through Samarkand. This file switches the
// stage between the two worlds and runs the drive: the driver's inputs, an automatic gearbox on
// top of the show floor's drivetrain, the car on the street, the camera behind it, the map.
import { AgXToneMapping, MathUtils, Matrix4, Scene, Vector3, WebGLRenderTarget } from 'three';
import { createPost } from './post.js';
import { Cockpit } from '../scene/cockpit.js';
import { bakeShadows, carFrames } from '../scene/shadowProxy.js';
import { RoadAudio } from '../audio/roadAudio.js';
import { assetUrl } from '../assetUrl.js';
import { loadCity } from './cityData.js';
import { buildCity, VIEW_LAYER } from './city.js';
import { SCANS, loadScan, regionOf } from './scans.js';
import { Vehicle } from './vehicle.js';
import { Minimap } from './minimap.js';
import { TyreMarks } from './tyreMarks.js';
import { RoadGraph, NavVoice, progress, distanceText, OFF_ROUTE_M } from './gps.js';
import { RouteLine } from './routeLine.js';
import { MapView } from './mapView.js';
import NAV from '../audio/sets/nav.json';

// Daylight is some ten times brighter than the hall: the lens is stopped down to match.
const EXPOSURE = 0.6;

// Camera places. Distances in metres on top of the car's own half length and height.
const VIEWS = [
  { id: 'chase', name: 'Chase', back: 4.4, up: 0.72, ahead: 3, lookUp: 0.95, fov: 52, follow: 5.5 },
  { id: 'cabin', name: 'Cockpit', cabin: true, fov: 64 },
  { id: 'close', name: 'Close', back: 2.5, up: 0.06, ahead: 4, lookUp: 0.8, fov: 60, follow: 8 },
  { id: 'hood', name: 'Hood', mount: true, fov: 68 },
  { id: 'high', name: 'High', back: 9.5, up: 5, ahead: 2, lookUp: 0.6, fov: 46, follow: 4 },
];

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const _bodyM = new Matrix4();
const _stanceInv = new Matrix4();
const _up = new Vector3();
const UP = new Vector3(0, 1, 0);
const LOOK = { left: Math.PI / 2, right: -Math.PI / 2, back: Math.PI, front: 0 };
// drift scores, as the game names them by size
const DRIFT_NAMES = [
  [6000, 'AFSONAVIY DRIFT'],
  [2500, 'AJOYIB DRIFT'],
  [800, 'YAXSHI DRIFT'],
  [0, 'DRIFT'],
];

export class Ride {
  constructor(app) {
    this.app = app;
    this.stage = app.stage;
    this.active = false;
    this.city = null;
    this.data = null;
    this.scans = [];
    this.vehicle = null;
    this.minimap = null;
    this.input = { steer: 0, gas: 0, brake: 0, handbrake: 0, clutch: false };
    this.reverse = false;
    this.drift = false; // drift mode: the tyres can let go (see vehicle.js)
    this.manual = false; // the gearbox on E and Q instead of by itself
    this.showTelemetry = false;
    this.marks = null;
    this._lookDir = null; // 'left' | 'right' | 'back' | 'front' while an arrow key is held
    this._clutchWas = false;
    this._history = []; // the last twenty seconds of the drive, for the rewind
    this._histClock = 0;
    this._time = 0; // seconds of drive (the map's pause does not count)
    this._rewoundAt = -1e9;
    this._skill = { live: false, points: 0, idle: 0, best: 0 };
    this._hudClock = 0;
    this._moving = 0;
    this._still = 0;
    // the satnav
    this.paused = false; // the big map is open: the drive waits
    this.graph = null;
    this.route = null;
    this.goal = null;
    this.goalName = '';
    this.routeLine = null;
    this.mapView = null;
    this.voice = null;
    this._nav = { index: 0, along: 0, off: 0, arrived: false };
    this.view = 0;
    this.where = { street: '', sight: '' };
    this._yaw = 0;
    this._orbit = 0;
    this._pull = 1; // how far out the chase camera may stand (1: all the way; less: a wall is in the way)
    this._orbitHold = 0;
    this._revHold = 0;
    this._shiftWait = 0;
    this._whereClock = 0;
    this._mapClock = 0;
    this._lastRoad = null;
    this._focus = new Vector3();
    this._eye = new Vector3();
    this._look = new Vector3();
    this.cockpit = null;
    this._saved = null;
    this._drag = null;
    // frame-time watch: the picture's pixel density follows what the graphics can carry
    this._gov = { sum: 0, n: 0, last: 0, top: Infinity };
    // monuments that came down behind the scenes, sent to the graphics card a piece per frame
    this._warmQueue = [];
    this._warmScene = new Scene();
    this._warmTarget = null;
    this._onDown = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      this._drag = { id: e.pointerId, x: e.clientX };
    };
    this._onMove = (e) => {
      if (!this._drag || e.pointerId !== this._drag.id) return;
      this._orbit = MathUtils.clamp(this._orbit - (e.clientX - this._drag.x) * 0.006, -Math.PI, Math.PI);
      this._drag.x = e.clientX;
      this._orbitHold = 1.2;
    };
    this._onUp = (e) => {
      if (this._drag && e.pointerId === this._drag.id) this._drag = null;
    };
  }

  /** Fetch the map, build the city and bring the real monuments down. Once; later visits reuse it. */
  async load(onProgress) {
    if (this.city) return;
    // The monument by the start comes down while the map is read and the city is built; the
    // others follow behind the scenes and appear when they arrive (their blocks are kept free).
    const bring = (scan) =>
      loadScan(this.stage.loader, scan).then((loaded) => {
        // after the flat layers of the ground, which do not write depth
        loaded.root.traverse((o) => o.isMesh && (o.renderOrder = 9));
        return loaded;
      });
    const first = bring(SCANS[0]);
    first.catch(() => {}); // reported below, where it is awaited
    this.data = await loadCity(assetUrl('city/samarkand.json'));
    onProgress?.(0.12);
    const regions = SCANS.map(regionOf);
    const city = await buildCity({
      renderer: this.stage.renderer,
      data: this.data,
      quality: this.stage.quality,
      weak: this.stage.gpuWeak,
      regions,
      start: this.data.spawn,
      onProgress: (f) => onProgress?.(0.12 + 0.68 * f),
    });
    const loaded = await first;
    this.city = city;
    // the first one while the loading screen is still up: all of it now
    this._warmQueue.push({ loaded, i: 0, meshes: null });
    while (this._warmQueue.length) this._warmStep();
    this.scans = [loaded];
    for (const scan of SCANS.slice(1)) {
      bring(scan)
        .then((later) => this._warmQueue.push({ loaded: later, i: 0, meshes: null }))
        .catch((err) => console.warn('[ride] a monument did not load:', scan.id, err));
    }
    this.regions = regions;
    this.vehicle = new Vehicle(city.index);
    this.marks = new TyreMarks(city.group);
    this.routeLine = new RouteLine(city.group);
    onProgress?.(1);
  }

  /** @param {HTMLCanvasElement} [mapCanvas] where the corner map is drawn */
  enter(mapCanvas) {
    if (this.active || !this.city) return;
    const { stage, city } = this;
    const { scene, camera, renderer, env } = stage;
    this._saved = {
      background: scene.background,
      backgroundBlurriness: scene.backgroundBlurriness,
      backgroundIntensity: scene.backgroundIntensity,
      environment: scene.environment,
      environmentIntensity: scene.environmentIntensity,
      fog: scene.fog,
      exposure: renderer.toneMappingExposure,
      toneMapping: renderer.toneMapping,
      shadowAuto: renderer.shadowMap.autoUpdate,
      fov: camera.fov,
      near: camera.near,
      far: camera.far,
      carPosition: stage.car.root.position.clone(),
      carHeading: stage.car.root.rotation.y,
      contact: env.contact.material.uniforms.uStrength.value,
      blur: stage.blurCopies,
    };
    for (const o of [env.floor, env.reflection, env.ring, env.key, ...(env.extras ?? [])]) if (o) o.visible = false;
    env.contact.material.uniforms.uStrength.value = 0.5; // the sun draws the real shadow here
    scene.add(city.group);
    scene.background = city.sky.background;
    scene.backgroundBlurriness = 0;
    // the sky a little below the light it gives: the deep blue of a clear Samarkand day (at full
    // strength the film curve washed it pale)
    scene.backgroundIntensity = this.tone?.background ?? 0.78;
    scene.environment = city.sky.environment;
    scene.environmentIntensity = this.tone?.environment ?? 1;
    scene.fog = city.fog;
    // AgX: highlights roll off like film; the show floor keeps its neutral curve for the paint
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = this.tone?.exposure ?? EXPOSURE;
    // (a world with its own graphics settings, the race, sets its finishing passes itself)
    if (this.ownPost !== false && !stage.gpuWeak && stage.quality === 'high') {
      this.post ??= createPost(renderer, scene, camera, this.postLook);
      stage.post = this.post;
    }
    renderer.shadowMap.autoUpdate = true;
    camera.near = 0.3;
    camera.far = 3200;
    camera.clearViewOffset();
    camera.layers.enable(VIEW_LAYER);
    // Built-in graphics: the screen's pixel density at most 1, and no wheel blur copies (each
    // is the wheel drawn again). The frame-time watch then lowers the density further if needed.
    this._gov.top = stage.gpuWeak ? 1 : Infinity;
    this._gov.sum = this._gov.n = this._gov.last = 0;
    stage.setPixelCap(this._gov.top);
    if (stage.gpuWeak && stage.blurCopies > 1) {
      stage.blurCopies = 1;
      stage.car.setBlurCopies(1);
    }
    this.active = true;
    stage.ride = this;
    if (mapCanvas && (!this.minimap || this.minimap.canvas !== mapCanvas)) this.minimap = new Minimap(mapCanvas, this.data, this.regions);
    this.vehicle.setCar(stage.car);
    this.vehicle.drift = this.drift;
    this.marks.setCar(stage.car);
    this._cockpitFor(stage.car);
    this._bakeCar(stage.car);
    const s = this.data.spawn;
    this.reverse = false;
    this.input.steer = this.input.gas = this.input.brake = this.input.handbrake = 0;
    this.input.clutch = false;
    this._history.length = 0;
    this._skill.live = false;
    this._lastRoad = { x: s.x, z: s.z, heading: s.heading };
    this.placeCar(s.x, s.z, s.heading);
    stage.canvas.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    window.addEventListener('pointercancel', this._onUp);
    this._camera(0, true);
    // the squares near the start stand already; the rest comes in a little each frame
    this._light(1);
    this._where(true);
    stage.invalidate();
  }

  exit() {
    if (!this.active) return;
    const { stage, city, app } = this;
    const { scene, camera, renderer, env } = stage;
    const s = this._saved;
    stage.canvas.removeEventListener('pointerdown', this._onDown);
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    window.removeEventListener('pointercancel', this._onUp);
    // the car comes to rest in neutral before it is back on the turntable
    const sim = app.sim;
    if (sim) {
      sim.speed = 0;
      sim.spin = 0;
      sim.brake = 0;
      sim.gear = 0;
      sim._shift = null;
    }
    app.throttleTarget = 0;
    this.reverse = false;
    this.cockpit?.dispose();
    this.cockpit = null;
    this._bakeCar(null);
    this.road?.silence();
    city.group.removeFromParent();
    scene.background = s.background;
    scene.backgroundBlurriness = s.backgroundBlurriness;
    scene.backgroundIntensity = s.backgroundIntensity;
    scene.environment = s.environment;
    scene.environmentIntensity = s.environmentIntensity;
    scene.fog = s.fog;
    renderer.toneMappingExposure = s.exposure;
    renderer.toneMapping = s.toneMapping;
    stage.post = null;
    renderer.shadowMap.autoUpdate = s.shadowAuto;
    renderer.shadowMap.needsUpdate = true;
    camera.fov = s.fov;
    camera.near = s.near;
    camera.far = s.far;
    camera.layers.disable(VIEW_LAYER);
    stage.setPixelCap(Infinity);
    if (stage.blurCopies !== s.blur) {
      stage.blurCopies = s.blur;
      stage.car.setBlurCopies(s.blur);
    }
    for (const o of [env.floor, env.reflection, env.ring, env.key, ...(env.extras ?? [])]) if (o) o.visible = true;
    env.contact.material.uniforms.uStrength.value = s.contact;
    env.contact.position.x = 0;
    env.contact.position.z = 0;
    env.contact.rotation.z = s.carHeading;
    stage.car.root.position.copy(s.carPosition);
    stage.car.root.rotation.y = s.carHeading;
    this.active = false;
    stage.ride = null;
    stage._applyViewOffset();
    stage._fit();
    stage.invalidate();
  }

  placeCar(x, z, heading) {
    this.vehicle.place(x, z, heading);
    this._history.length = 0; // no rewinding across a jump
    if (this.app.sim) this.app.sim.spin = 0;
    this.marks?.cut();
    this._yaw = heading;
    this._orbit = 0;
    this._applyPose();
  }

  /** E (+1) and Q (-1): the gearbox goes manual and takes the shift. */
  shift(dir) {
    const sim = this.app.sim;
    if (!sim) return;
    this.manual = true;
    if (this.reverse) return;
    if (dir > 0) sim.shiftUp();
    else if (sim.gear > 1) sim.shiftDown();
  }

  /** An arrow key held: the view turns to that side (null: back to the road ahead). */
  look(dir) {
    const was = this._lookDir;
    this._lookDir = dir;
    if (dir) {
      this._orbit = LOOK[dir];
      this._orbitHold = 0.25;
    } else if (was) {
      // let go: straight back to the road ahead, as the game cuts back
      this._orbit = 0;
      this._orbitHold = 0;
    }
  }

  /**
   * R: back three seconds, as the game's rewind (pressed again soon after, three more).
   * @returns {number} seconds rewound (0: nothing recorded, the car went back onto the road)
   */
  rewind() {
    const h = this._history;
    const now = this._time;
    if (!h.length) {
      this.reset();
      return 0;
    }
    const from = now - this._rewoundAt < 2 ? h[h.length - 1].t : now;
    let i = h.length - 1;
    while (i > 0 && h[i].t > from - 3) i--;
    const s = h[i];
    h.length = i + 1;
    const span = Math.max(0, from - s.t);
    this._rewoundAt = now;
    // the history's clock goes on from the moment it rewound to
    for (const e of h) e.t += now - s.t;
    const v = this.vehicle;
    const sim = this.app.sim;
    v.place(s.x, s.z, s.heading);
    v.vy = s.vy;
    v.yawRate = s.yawRate;
    v.steer = s.steer;
    v.spin = s.spin;
    v.slip = s.slip;
    v.slide = s.slide ?? 0;
    v._betaWas = s.rear;
    this.reverse = s.reverse;
    if (sim) {
      sim.speed = s.speed;
      sim.spin = s.spin;
      sim._shift = null;
      if (s.gear !== sim.gear) {
        sim.gear = s.gear;
        this.app.audio.shift?.({ from: s.gear, to: s.gear, up: false, running: true });
      }
      sim.rpm = s.rpm;
    }
    this.marks?.cut();
    this._skill.live = false;
    this.app.hud.ride.skill(null);
    this._yaw = s.heading + s.slip * 0.8;
    this._applyPose();
    return span;
  }

  _record(dt) {
    if (this.paused) return;
    this._time += dt;
    this._histClock += dt;
    if (this._histClock < 0.1) return;
    this._histClock = 0;
    const v = this.vehicle;
    const sim = this.app.sim;
    if (!sim || (Math.abs(sim.speed) < 0.2 && this._history.length && Math.abs(this._history[this._history.length - 1].speed) < 0.2)) return;
    this._history.push({
      t: this._time,
      x: v.x,
      z: v.z,
      heading: v.heading,
      vy: v.vy,
      yawRate: v.yawRate,
      steer: v.steer,
      spin: v.spin,
      slip: v.slip,
      slide: v.slide,
      rear: v._rearSlip(sim.speed),
      speed: sim.speed,
      gear: sim.gear,
      rpm: sim.rpm,
      reverse: this.reverse,
    });
    if (this._history.length > 200) this._history.shift();
  }

  /**
   * Drift scoring, as the game does it: points while the tail is out (more for a bigger angle
   * and more speed), banked a moment after the slide ends, lost in a crash.
   */
  _score(dt) {
    const v = this.vehicle;
    const sim = this.app.sim;
    const s = this._skill;
    const hud = this.app.hud.ride;
    const kmh = Math.abs(sim?.speed ?? 0) * 3.6;
    const angle = Math.abs(v._rearSlip(sim?.speed ?? 0)) * 57.3;
    if (s.live && v.bump > 0.35) {
      s.live = false;
      hud.skill('lost', 'CRASH', 0, 'Drift points lost');
      return;
    }
    if (!this.reverse && angle > 12 && kmh > 25) {
      if (!s.live) {
        s.live = true;
        s.points = 0;
      }
      s.idle = 0;
      s.points += dt * (angle - 8) * kmh * 0.35;
    } else if (s.live) {
      s.idle += dt;
      if (s.idle > 1.1) {
        s.live = false;
        const pts = Math.round(s.points / 10) * 10;
        s.best = Math.max(s.best, pts);
        const name = DRIFT_NAMES.find(([at]) => pts >= at)[1];
        hud.skill('banked', name, pts, `+${pts.toLocaleString('ru-RU')} ochko`);
        return;
      }
    }
    if (s.live) {
      this._hudClock += dt;
      if (this._hudClock >= 0.1) {
        this._hudClock = 0;
        hud.skill('live', 'DRIFT', Math.round(s.points / 10) * 10, `${Math.round(angle)}°`);
      }
    }
  }

  /** The dial, the flags and the telemetry, every frame. */
  _display(dt) {
    const sim = this.app.sim;
    const v = this.vehicle;
    const hud = this.app.hud;
    if (!sim) return;
    const kmh = Math.abs(sim.speed) * 3.6;
    hud.ride.update({
      rpm: sim.rpm,
      kmh,
      gear: this.reverse ? 'R' : sim.gear,
      manual: this.manual,
      drift: this.drift,
      handbrake: this.input.handbrake > 0,
      state: sim.state,
      shifting: sim.shifting,
      limiter: sim.limiting,
    });
    if (this.showTelemetry) {
      this._telClock = (this._telClock ?? 0) + dt;
      if (this._telClock >= 0.1) {
        this._telClock = 0;
        const deg = (a) => `${Math.round(a * 57.3)}°`;
        hud.ride.telemetry([
          ['Lateral force', `${v.lateral.toFixed(2)} g`],
          ['Long. force', `${(sim.accel / 9.81).toFixed(2)} g`],
          ['Drift angle', deg(Math.abs(v._rearSlip(sim.speed)))],
          ['Wheelspin', `${(v.spin * 3.6).toFixed(0)} km/h`],
          ['Body roll', `${(this.stage.car.body.rotation.z * 57.3).toFixed(1)}°`],
          ['Steering', deg(v.steer)],
          ['Revs', `${Math.round(sim.rpm)}`],
          ['Mode', `${this.drift ? 'drift' : 'grip'} · ${this.manual ? 'MT' : 'AT'}`],
        ]);
      }
    }
    // the key list, as a game shows its prompts: there while the car stands, gone once it drives
    if (kmh > 15) {
      this._moving += dt;
      this._still = 0;
    } else {
      this._still += dt;
      this._moving = 0;
    }
    const keys = document.getElementById('keys-ride');
    if (keys) {
      if (this._moving > 4) keys.classList.add('is-faded');
      else if (this._still > 3) keys.classList.remove('is-faded');
    }
  }

  // --- the satnav --------------------------------------------------------------------------------

  /** M: the big map, open or closed; the drive waits while it is open. */
  toggleMap() {
    if (this.mapView?.open) {
      this.closeMap();
      return;
    }
    this.mapView ??= new MapView(this.app.hud.root, this.data, {
      onPick: (x, z, name) => this.setGoal(x, z, name),
      onClear: () => this.clearRoute(),
      onClose: () => this.closeMap(),
    });
    this.mapView.setRoute(this.route, this.goal, this.goalName);
    this.mapView.show(this.vehicle);
    this.paused = true;
  }

  closeMap() {
    if (!this.mapView?.open) return;
    this.mapView.hide();
    this.paused = false;
  }

  /** A destination: the way there is worked out along the streets. */
  setGoal(x, z, name = '') {
    this.graph ??= new RoadGraph(this.data);
    const v = this.vehicle;
    const route = this.graph.route({ x: v.x, z: v.z, heading: this.reverse ? v.heading + Math.PI : v.heading }, { x, z });
    if (!route) {
      this.app.hud.toast('No way there along the streets');
      return false;
    }
    this.goal = { x: route.to.x, z: route.to.z };
    this.goalName = name;
    this._useRoute(route);
    this.voice ??= new NavVoice(this.app.audio, NAV, (file) => assetUrl(`audio/nav/${file}`));
    this.voice.say('route');
    this.mapView?.setRoute(route, this.goal, name);
    return true;
  }

  clearRoute() {
    this.route = null;
    this.goal = null;
    this.goalName = '';
    this.routeLine.set(null);
    this.mapView?.setRoute(null, null);
    this.voice?.stop();
    this.app.hud.ride.nav(null);
  }

  _useRoute(route) {
    this.route = route;
    this._nav = { index: 0, along: 0, off: 0, arrived: false };
    this.routeLine.set(route);
  }

  /** Every frame with a route: where the car is on it, the next turn, the voice, the way back. */
  _navigate(dt) {
    const route = this.route;
    if (!route) return;
    const v = this.vehicle;
    const sim = this.app.sim;
    const n = this._nav;
    const p = progress(route, v.x, v.z, n.index);
    n.index = p.index;
    n.along = Math.max(n.along - 20, p.along);
    // off the route for two seconds: the way is worked out again from here
    n.off = p.off > OFF_ROUTE_M ? n.off + dt : 0;
    if (n.off > 2 && !this.paused) {
      const again = this.graph.route({ x: v.x, z: v.z, heading: v.heading }, this.goal);
      n.off = 0;
      if (again) {
        this._useRoute(again);
        this.mapView?.setRoute(again, this.goal, this.goalName);
        this.voice?.say('reroute');
      }
      return;
    }
    this.routeLine.update(n.along, dt, (i) => this.data.roads[i]);
    const step = route.steps.find((s) => s.at > n.along + 2) ?? route.steps[route.steps.length - 1];
    const d = Math.max(0, step.at - n.along);
    const left = Math.max(0, route.length - n.along);
    const speed = Math.abs(sim?.speed ?? 0);
    this.app.hud.ride.nav({
      kind: step.kind,
      distance: distanceText(d),
      street: step.kind === 'arrive' ? this.goalName || 'Manzil' : step.street,
      left: `${distanceText(left)}\n${Math.max(1, Math.round(left / Math.max(speed, 8) / 60))} daq`,
    });
    if (step.kind === 'arrive') {
      if (left < 22 && !n.arrived) {
        n.arrived = true;
        this.voice?.say('arrive');
        this.app.hud.toast(`Manzilga yetdingiz${this.goalName ? `: ${this.goalName}` : ''}`);
        setTimeout(() => this.route === route && this.clearRoute(), 2500);
      }
      return;
    }
    // Yandex-style prompts: once well before the turn, once nearer, and "now" just before it
    const now = Math.max(30, speed * 3.2);
    const calls = speed > 16 ? [1000, 400] : [500, 200];
    for (const at of calls) {
      if (step.said.has(at) || d > at + 15 || d <= now + 50) continue;
      // said once for this distance and every larger one it has already passed
      for (const c of calls) if (c + 15 >= d) step.said.add(c);
      this.voice?.sayTurn(step.kind, d);
      break;
    }
    if (!step.said.has('now') && d <= now) {
      step.said.add('now');
      for (const c of calls) step.said.add(c);
      this.voice?.sayTurn(step.kind, null);
    }
  }

  /** Drift mode on or off. @returns {boolean} on */
  toggleDrift() {
    this.drift = !this.drift;
    if (this.vehicle) this.vehicle.drift = this.drift;
    return this.drift;
  }

  /** Back onto the last stretch of road the car was driving on. */
  reset() {
    const sim = this.app.sim;
    if (sim) sim.speed = 0;
    this.reverse = false;
    const r = this._lastRoad ?? this.data.spawn;
    this.placeCar(r.x, r.z, r.heading);
  }

  nextView() {
    this.view = (this.view + 1) % VIEWS.length;
    return VIEWS[this.view].name;
  }

  _applyPose() {
    const { car, env } = this.stage;
    const v = this.vehicle;
    car.root.position.set(v.x, 0, v.z);
    car.root.rotation.y = v.heading;
    env.contact.position.x = v.x;
    env.contact.position.z = v.z;
    env.contact.rotation.z = v.heading;
  }

  // --- the drive, one step of the simulation at a time ------------------------------------------

  /** Before the drivetrain's step: pedals, direction, gear. */
  control(dt) {
    const { app, input } = this;
    const sim = app.sim;
    if (sim.state !== 'running') {
      app.throttleTarget = 0;
      sim.brake = Math.max(input.brake, 0.15); // parked
      return;
    }
    const still = sim.speed < 0.4;
    // the clutch: held, the engine runs free; let go at high revs in drift mode, it kicks the
    // driven wheels into a spin (a clutch kick, the drifter's way to break the rear loose)
    sim.clutch = !!input.clutch;
    if (this._clutchWas && !input.clutch && sim.gear >= 1 && !this.reverse && this.vehicle.drift) {
      const s = sim.spec;
      const perMs = (60 * s.gears[sim.gear - 1] * s.finalDrive) / (2 * Math.PI * s.wheelRadius);
      const excess = sim.rpm - sim.lockedRpm(sim.gear);
      if (excess > 300) this.vehicle.spin += (excess / perMs) * 0.7;
    }
    this._clutchWas = !!input.clutch;
    if (!this.reverse) {
      // held on the brake at a standstill: the car goes into reverse
      this._revHold = still && input.brake > 0.5 && input.gas < 0.1 ? this._revHold + dt : 0;
      if (this._revHold > 0.35) {
        this.reverse = true;
        this._revHold = 0;
      }
    } else if (still && input.gas > 0.5 && input.brake < 0.1) {
      this.reverse = false;
    }
    if (this.reverse) {
      // the pedals swap: "brake" drives backwards (gently, to walking pace), "gas" stops
      app.throttleTarget = sim.speed < 7 ? input.brake * 0.42 : 0;
      sim.brake = input.gas;
    } else {
      app.throttleTarget = input.gas * this._driftThrottle(dt);
      sim.brake = input.brake;
    }
    // automatic gearbox (manual: only the first gear from a standstill, as a driver would)
    this._shiftWait -= dt;
    if (sim.shifting || this._shiftWait > 0) return;
    if (this.manual && !this.reverse) {
      if (sim.gear === 0 && app.throttleTarget > 0.03 && sim.shiftUp()) this._shiftWait = 0.4;
      return;
    }
    // In a slide a driver holds the gear: a shift mid-drift drops the power and the car
    // straightens or spins. Only the limiter itself moves it up.
    const v = this.vehicle;
    if (v.drift && !this.reverse && sim.gear >= 1 && (Math.abs(v.slip) > 0.1 || this.input.handbrake > 0)) {
      if (sim.gear < sim.spec.gears.length && sim.rpm > sim.spec.redline * 0.985 && sim.shiftUp()) this._shiftWait = 0.4;
      return;
    }
    const want = this._gearFor(sim, app.throttleTarget);
    if (want === sim.gear) return;
    if (want > sim.gear ? sim.shiftUp() : sim.shiftDown()) this._shiftWait = 0.4;
  }

  /**
   * Drift mode's throttle, as the drift modes of real cars do it (BMW's M Dynamic Mode, Ford's
   * Drift Mode): the driven wheels may spin, but only within a window, so the tyres keep some of
   * their side grip and full throttle holds a slide instead of washing it wide. The engine is
   * eased back while the wheels spin more than 4 m/s faster than the road, never below 0.3.
   */
  _driftThrottle(dt) {
    const v = this.vehicle;
    const want = v.drift ? Math.max(0.3, Math.min(1, 1 - (v.spin - 4) / 5)) : 1;
    this._tc = (this._tc ?? 1) + (want - (this._tc ?? 1)) * (1 - Math.exp(-dt * (want < (this._tc ?? 1) ? 14 : 5)));
    return this._tc;
  }

  _gearFor(sim, throttle) {
    const s = sim.spec;
    const g = sim.gear;
    if (g === 0) return throttle > 0.03 || sim.speed > 1 ? 1 : 0;
    if (this.reverse) return g > 1 ? g - 1 : 1;
    const f = sim.rpm / s.redline;
    // Drift mode: the gears are held as a drifter holds them, up only near the limiter and down
    // only when the revs have fallen away; no kick-down (a shift in a slide breaks it).
    if (this.vehicle.drift) {
      if (g < s.gears.length && f > 0.97) return g + 1;
      if (g > 1 && f < 0.3) return g - 1;
      return g;
    }
    // light foot: early shifts; flat out: to the top of the revs
    if (g < s.gears.length && f > 0.56 + 0.38 * throttle) return g + 1;
    if (g > 1 && f < 0.24 + 0.2 * throttle) return g - 1;
    if (g > 1 && throttle > 0.92 && sim.lockedRpm(g - 1) < s.redline * 0.8) return g - 1; // kick-down
    return g;
  }

  /** After the drivetrain's step: move the car with the speed it now has. */
  move(dt) {
    const sim = this.app.sim;
    const v = this.vehicle;
    const dir = this.reverse ? -1 : 1;
    // the handbrake comes on in a tenth of a second and off a little slower
    v.handbrake += Math.max(-dt / 0.15, Math.min(dt / 0.1, this.input.handbrake - v.handbrake));
    const push = this.reverse ? 0 : (sim.push ?? 0);
    const r = v.step(dt, sim.speed * dir, this.input.steer, sim.accel * dir, push);
    if (r.keep < 1) sim.speed *= r.keep;
    if (r.scrub > 0.01 && sim.speed > 0) sim.speed = Math.max(0, sim.speed - r.scrub * dt);
    if (this.reverse) {
      sim.spin = 0;
      return;
    }
    // The slide trades speed along the car for speed across it. The push the tyres cannot put
    // down does not move the car: it turns the driven wheels faster than the road.
    sim.speed = Math.max(0, sim.speed + r.along * dt);
    sim.spin = v.spin;
  }

  /** What the car's body and wheels are doing, for the rig. */
  bodyState(state) {
    const sim = this.app.sim;
    const dir = this.reverse ? -1 : 1;
    state.rolling = true;
    state.wheelOmega = sim.wheelOmega * dir;
    state.driveOmega = sim.driveOmega * dir;
    state.rearLock = Math.min(1, this.vehicle.handbrake * 1.4);
    state.accel = sim.accel * dir;
    state.steer = this.vehicle.steer;
    state.lateral = this.vehicle.lateral;
    return state;
  }

  // --- every frame ---------------------------------------------------------------------------

  /** Called by the stage after the car has moved. */
  afterCar(dt) {
    this._govern();
    this._warmStep();
    this._applyPose();
    if (this.cockpit?.car !== this.stage.car) this._cockpitFor(this.stage.car);
    if (this._shadowCar !== this.stage.car) this._bakeCar(this.stage.car);
    const sim = this.app.sim;
    this.cockpit?.update(dt, {
      rpm: sim?.rpm ?? 0,
      kmh: Math.abs(sim?.speed ?? 0) * 3.6,
      steer: this.vehicle.steer,
      gear: this.reverse ? 'R' : (sim?.gear ?? 0),
      running: sim?.state === 'running',
    });
    this._record(dt);
    this._score(dt);
    this._display(dt);
    this._navigate(dt);
    // rubber on the road, smoke in the air
    const v = this.vehicle;
    const spin = sim?.spin ?? 0;
    this.marks.update(dt, v, (sim?.speed ?? 0) * (this.reverse ? -1 : 1), spin);
    // the tyres, the wind, the cabin
    if (this.app.audio?.ctx) {
      this.road ??= new RoadAudio(this.app.audio);
      const moving = Math.abs(sim?.speed ?? 0) > 0.6 || spin > 0.5;
      this.road.update(dt, {
        kmh: Math.abs(sim?.speed ?? 0) * 3.6,
        lateralG: v.lateral,
        brake: this.reverse ? this.input.gas : this.input.brake,
        bump: v.bump,
        cabin: !!VIEWS[this.view].cabin,
        slide: moving ? Math.max(v.rearSlide, v.frontSlide * 0.8, Math.min(1, spin / 5)) : 0,
        slideSpeed: Math.max(v.slideSpeed, spin),
      });
    }
    this._camera(dt, false);
    this._light();
    this._whereClock -= dt;
    if (this._whereClock <= 0) {
      this._whereClock = 0.3;
      this._where(false);
    }
    this._mapClock -= dt;
    if (this.minimap && this._mapClock <= 0) {
      this._mapClock = 1 / 30;
      this.minimap.draw(this.vehicle.x, this.vehicle.z, this.vehicle.heading, this.route, this._nav.index);
    }
  }

  /**
   * Every two seconds: when frames came slower than 30 a second, draw 15 % fewer pixels across
   * (down to 0.7 of the screen's density); when faster than 58, give some back.
   */
  _govern() {
    const g = this._gov;
    const now = performance.now();
    const gap = g.last ? now - g.last : 0;
    g.last = now;
    if (gap <= 0 || gap > 150) return; // a hidden tab or a one-off stall, not the graphics
    g.sum += gap;
    g.n++;
    if (g.sum < 2000) return;
    const mean = g.sum / g.n;
    g.sum = g.n = 0;
    const stage = this.stage;
    const top = Math.min(window.devicePixelRatio || 1, 2, g.top);
    let cap = Math.min(stage.pixelCap, top);
    if (mean > 33 && cap > 0.7) cap = Math.max(0.7, cap * 0.85);
    else if (mean < 17.2 && cap < top) cap = Math.min(top, cap / 0.85);
    else return;
    stage.setPixelCap(Math.round(cap * 1000) / 1000);
  }

  /**
   * One piece of a monument that has just come down: its texture and its geometry are sent to
   * the graphics card now, by drawing the piece alone into a 1 x 1 picture. A scan is 10 to 30
   * pieces with 2048 x 2048 photographs; all at once, the first frame it came into view took
   * 200 to 300 ms. When every piece is there, the monument joins the city.
   */
  _warmStep() {
    const w = this._warmQueue[0];
    if (!w) return;
    const root = w.loaded.root;
    if (!w.meshes) {
      w.meshes = [];
      root.traverse((o) => o.isMesh && w.meshes.push(o));
      this._warmScene.add(root);
    }
    const m = w.meshes[w.i++];
    if (m) {
      const renderer = this.stage.renderer;
      for (const o of w.meshes) o.visible = o === m;
      const culled = m.frustumCulled;
      m.frustumCulled = false;
      if (m.material.map) renderer.initTexture(m.material.map);
      this._warmTarget ??= new WebGLRenderTarget(1, 1);
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(this._warmTarget);
      renderer.render(this._warmScene, this.stage.camera);
      renderer.setRenderTarget(before);
      m.frustumCulled = culled;
      for (const o of w.meshes) o.visible = true;
    }
    if (w.i < w.meshes.length) return;
    this._warmQueue.shift();
    this.city.group.add(root);
    if (!this.scans.includes(w.loaded)) this.scans.push(w.loaded);
    this.stage.invalidate();
  }

  /**
   * The car's pieces merged for the sun's shadow map, one draw per moving part instead of some
   * 250 (shadowProxy.js: the shadow stays the same); undone when the car leaves the street.
   */
  _bakeCar(car) {
    this._shadowBake?.restore();
    // the cockpit's moving parts (steering wheel, needles) move on their own too
    const live = this.cockpit?.car === car ? [...this.cockpit.steer.map((s) => s.o), ...this.cockpit.needles.map((n) => n.o)] : [];
    this._shadowBake = car ? bakeShadows(car.root, [...carFrames(car), ...live]) : null;
    this._shadowCar = car;
  }

  /** The live steering wheel, needles and screens of the car now on the street. */
  _cockpitFor(car) {
    this.cockpit?.dispose();
    this.cockpit = car ? new Cockpit(car, this.app.config) : null;
    this.cockpit?.start();
  }

  _camera(dt, snap) {
    const { stage, vehicle } = this;
    const camera = stage.camera;
    const car = stage.car;
    const view = VIEWS[this.view];
    const speed = Math.abs(this.app.sim?.speed ?? 0);
    const fast = Math.min(1, speed / 60);
    const fx = Math.sin(vehicle.heading);
    const fz = Math.cos(vehicle.heading);
    // a look around with the mouse or a finger drifts back behind the car; an arrow key holds it
    if (this._lookDir) {
      this._orbit = LOOK[this._lookDir];
      this._orbitHold = 0.25;
    } else if (!this._drag) {
      this._orbitHold -= dt;
      if (this._orbitHold <= 0) this._orbit = MathUtils.damp(this._orbit, 0, 3, dt);
    }
    let fov = view.fov + (stage.reducedMotion ? 0 : fast * 8);
    // in the driver's seat the windscreen pillar is a hand away: a near plane of 3 cm
    const near = view.cabin ? 0.03 : 0.3;
    if (camera.near !== near) {
      camera.near = near;
      camera.far = view.cabin ? 1600 : 3200;
      camera.updateProjectionMatrix();
    }
    if (view.cabin && this.cockpit?.eye) {
      fov = view.fov + (stage.reducedMotion ? 0 : fast * 4);
      const e = this._eye.copy(this.cockpit.eye);
      // the head gives a little to the forces: sideways in a bend, back under the throttle
      e.x -= MathUtils.clamp(vehicle.lateral, -1.3, 1.3) * 0.028;
      e.z -= MathUtils.clamp((this.app.sim?.accel ?? 0) / 9.81, -1, 1) * 0.022;
      car.root.updateMatrixWorld();
      // eyes on the road, ten metres ahead and a little down; in a slide the driver looks where
      // the car is going; a drag looks round
      const turn = this._orbit + MathUtils.clamp(vehicle.slip, -1.1, 1.1) * 0.6;
      this._look.set(e.x + Math.sin(turn) * 10, e.y - 0.85, e.z + Math.cos(turn) * 10);
      // The seat rides on the body's springs: the head moves with the cabin as it rolls and
      // pitches, and the horizon tilts by most of the roll (the neck takes back a little).
      _up.set(0, 1, 0);
      if (car.body && car.stance) {
        _bodyM.copy(car.stance.matrix).multiply(car.body.matrix).multiply(_stanceInv.copy(car.stance.matrix).invert());
        e.applyMatrix4(_bodyM);
        this._look.applyMatrix4(_bodyM);
        _up.transformDirection(_bodyM).lerp(UP, 0.3).normalize();
      }
      _up.transformDirection(car.root.matrixWorld);
      camera.position.copy(e);
      car.root.localToWorld(camera.position);
      car.root.localToWorld(this._look);
      camera.up.copy(_up);
      camera.lookAt(this._look);
      camera.up.set(0, 1, 0);
    } else if (view.mount) {
      const y = car.size.y * 0.8;
      const yaw = vehicle.heading + this._orbit;
      camera.position.set(vehicle.x + fx * car.size.z * 0.1, y, vehicle.z + fz * car.size.z * 0.1);
      camera.lookAt(camera.position.x + Math.sin(yaw) * 20, y - 0.9, camera.position.z + Math.cos(yaw) * 20);
    } else {
      // The camera swings round behind the car a moment after it turns; in reverse it looks back.
      // In a slide it follows where the car is going, so the car is seen side-on (most of the
      // slip: a little of the heading stays, so the car never swings out of the picture).
      const course = vehicle.heading + MathUtils.clamp(vehicle.slip, -1.2, 1.2) * 0.8;
      const behind = this.reverse && speed > 0.5 ? vehicle.heading + Math.PI : course;
      this._yaw = snap ? behind : this._yaw + wrap(behind - this._yaw) * (1 - Math.exp(-dt * view.follow));
      const yaw = this._yaw + this._orbit;
      const back = car.size.z * 0.5 + view.back + fast * 1.2;
      let ex = vehicle.x - Math.sin(yaw) * back;
      let ez = vehicle.z - Math.cos(yaw) * back;
      let ey = car.size.y + view.up;
      // never behind a wall: pull the camera in to the first one between it and the car, at
      // once when a wall comes in between, gently back out when it has gone (no jumping)
      const clear = this.city.index.sight(vehicle.x, vehicle.z, ex, ez);
      const want = clear < 1 ? Math.max(0.22, clear - 0.07) : 1;
      this._pull = snap || want < this._pull ? want : MathUtils.damp(this._pull, want, 2.5, dt);
      const k = this._pull;
      if (k < 1) {
        ex = vehicle.x + (ex - vehicle.x) * k;
        ez = vehicle.z + (ez - vehicle.z) * k;
        ey += (1 - k) * 1.4;
      }
      camera.position.set(ex, ey, ez);
      camera.lookAt(vehicle.x + Math.sin(course) * view.ahead, view.lookUp, vehicle.z + Math.cos(course) * view.ahead);
    }
    fov = Math.round(fov * 10) / 10;
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /** The sun's shadow follows what the picture shows; the city is built where the eye has come. */
  _light(budget = 1) {
    const camera = this.stage.camera;
    camera.getWorldDirection(this._focus);
    this._focus.y = 0;
    if (this._focus.lengthSq() > 1e-6) this._focus.normalize();
    this._focus.multiplyScalar(this.city.reach * 0.7).add(camera.position);
    this._focus.y = 0;
    this.city.update(this._focus, camera.position, budget);
  }

  /** Which street this is, and which sight is near. */
  _where(force) {
    const { vehicle, data } = this;
    const road = this.city.index.roadAt(vehicle.x, vehicle.z);
    if (road && road.kind <= 4 && Math.abs(this.app.sim?.speed ?? 0) > 1 && !this.reverse) {
      this._lastRoad = { x: vehicle.x, z: vehicle.z, heading: vehicle.heading };
    }
    const street = road && road.name >= 0 ? data.names[road.name] : '';
    let sight = '';
    let best = 260;
    for (const s of data.sights) {
      const d = Math.hypot(s.x - vehicle.x, s.z - vehicle.z);
      if (d < best) {
        best = d;
        sight = s.name;
      }
    }
    if (force || street !== this.where.street || sight !== this.where.sight) {
      this.where = { street, sight };
      this.app.hud.setWhere(street, sight);
    }
    if (vehicle.edge) this.app.hud.toast('The edge of the map: nothing is built beyond');
  }

  // --- by hand (captures and checks) ----------------------------------------------------------

  /** Put the camera somewhere by hand (metres); the next frame of the drive takes it back. */
  setCamera(eye, look, fov) {
    const camera = this.stage.camera;
    if (!eye) {
      this._camera(0, true);
    } else {
      camera.position.set(...eye);
      camera.lookAt(...(look ?? [this.vehicle.x, 0.9, this.vehicle.z]));
      if (fov) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
    }
    this._light(999); // a view set by hand is built in full at once
  }
}
