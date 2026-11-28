// The ride: the car leaves the show floor and drives through Samarkand. This file switches the
// stage between the two worlds and runs the drive: the driver's inputs, an automatic gearbox on
// top of the show floor's drivetrain, the car on the street, the camera behind it, the map.
import { AgXToneMapping, MathUtils, Matrix4, Scene, Vector3, WebGLRenderTarget } from 'three';
import { createPost } from './post.js';
import { Cockpit } from '../scene/cockpit.js';
import { RoadAudio } from '../audio/roadAudio.js';
import { assetUrl } from '../assetUrl.js';
import { loadCity } from './cityData.js';
import { buildCity, VIEW_LAYER } from './city.js';
import { SCANS, loadScan, regionOf } from './scans.js';
import { Vehicle } from './vehicle.js';
import { Minimap } from './minimap.js';
import { TyreMarks } from './tyreMarks.js';

// Daylight is some ten times brighter than the hall: the lens is stopped down to match.
const EXPOSURE = 0.6;

// Camera places. Distances in metres on top of the car's own half length and height.
const VIEWS = [
  { id: 'chase', name: 'Ortdan', back: 4.4, up: 0.72, ahead: 3, lookUp: 0.95, fov: 52, follow: 5.5 },
  { id: 'cabin', name: 'Salon', cabin: true, fov: 64 },
  { id: 'close', name: 'Yaqin', back: 2.5, up: 0.06, ahead: 4, lookUp: 0.8, fov: 60, follow: 8 },
  { id: 'hood', name: 'Kapot', mount: true, fov: 68 },
  { id: 'high', name: 'Tepadan', back: 9.5, up: 5, ahead: 2, lookUp: 0.6, fov: 46, follow: 4 },
];

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const _bodyM = new Matrix4();
const _stanceInv = new Matrix4();
const _up = new Vector3();
const UP = new Vector3(0, 1, 0);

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
    this.input = { steer: 0, gas: 0, brake: 0, handbrake: 0 };
    this.reverse = false;
    this.drift = false; // drift mode: the tyres can let go (see vehicle.js)
    this.marks = null;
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
    for (const o of [env.floor, env.reflection, env.ring, env.key]) if (o) o.visible = false;
    env.contact.material.uniforms.uStrength.value = 0.5; // the sun draws the real shadow here
    scene.add(city.group);
    scene.background = city.sky.background;
    scene.backgroundBlurriness = 0;
    // the sky a little below the light it gives: the deep blue of a clear Samarkand day (at full
    // strength the film curve washed it pale)
    scene.backgroundIntensity = 0.78;
    scene.environment = city.sky.environment;
    scene.environmentIntensity = 1;
    scene.fog = city.fog;
    // AgX: highlights roll off like film; the show floor keeps its neutral curve for the paint
    renderer.toneMapping = AgXToneMapping;
    renderer.toneMappingExposure = EXPOSURE;
    if (!stage.gpuWeak && stage.quality === 'high') {
      this.post ??= createPost(renderer, scene, camera);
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
    const s = this.data.spawn;
    this.reverse = false;
    this.input.steer = this.input.gas = this.input.brake = this.input.handbrake = 0;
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
    for (const o of [env.floor, env.reflection, env.ring, env.key]) if (o) o.visible = true;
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
    if (this.app.sim) this.app.sim.spin = 0;
    this.marks?.cut();
    this._yaw = heading;
    this._orbit = 0;
    this._applyPose();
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
    // automatic gearbox
    this._shiftWait -= dt;
    if (sim.shifting || this._shiftWait > 0) return;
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
    const sim = this.app.sim;
    this.cockpit?.update(dt, {
      rpm: sim?.rpm ?? 0,
      kmh: Math.abs(sim?.speed ?? 0) * 3.6,
      steer: this.vehicle.steer,
      gear: this.reverse ? 'R' : (sim?.gear ?? 0),
      running: sim?.state === 'running',
    });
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
      this.minimap.draw(this.vehicle.x, this.vehicle.z, this.vehicle.heading);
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
    // a look around with the mouse or a finger drifts back behind the car
    if (!this._drag) {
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
    if (vehicle.edge) this.app.hud.toast('Xarita chegarasi: bu yog‘i chizilmagan');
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
