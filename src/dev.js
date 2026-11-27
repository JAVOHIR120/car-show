// Development helpers only (never bundled for production: imported behind import.meta.env.DEV).
import { SHOTS } from './cars.js';

export function installDevTools(app) {
  const { stage } = app;

  /** Render the current state and write the canvas to ./_snaps/<name>.png at full resolution. */
  async function snap(name = 'snap') {
    stage.renderNow();
    const blob = await new Promise((resolve) => stage.canvas.toBlob(resolve, 'image/png'));
    const res = await fetch(`/__snap?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
    return res.json();
  }

  /** Jump to a named shot (or a raw {theta, phi, radius, target}) and capture it. */
  async function shot(name, file) {
    const s = typeof name === 'string' ? SHOTS[name] : name;
    stage.rig.snapTo(stage.resolveShot(s));
    return snap(file ?? (typeof name === 'string' ? name : 'custom'));
  }

  /** Advance the simulation with a fixed step, without waiting for animation frames. */
  function step(seconds, dt = 1 / 60) {
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      stage.rig.update(dt);
      const state = stage.onFrame(dt);
      app.car.update(dt, state, stage.reducedMotion);
    }
    stage.renderNow();
  }

  function info() {
    const gl = stage.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = stage.renderer.info;
    return {
      gpu: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      size: [stage.canvas.width, stage.canvas.height],
      calls: r.render.calls,
      triangles: r.render.triangles,
      geometries: r.memory.geometries,
      textures: r.memory.textures,
      carSize: app.car.size.toArray().map((v) => +v.toFixed(3)),
      wheelRadius: +app.car.wheelRadius.toFixed(3),
      wheels: app.car.wheels.length,
      paintMaterials: app.car.paintMaterials.map((m) => m.name),
      lights: app.car.lights.map((l) => l.mat.name),
    };
  }

  /** Force an exact output size, independent of the browser pane (which may be hidden or scaled). */
  function frame(width, height, dpr = 1) {
    stage.frozen = true;
    stage.renderer.setPixelRatio(dpr);
    stage.renderer.setSize(width, height, false);
    stage.camera.aspect = width / height;
    stage.camera.updateProjectionMatrix();
    stage._fit();
    return [stage.canvas.width, stage.canvas.height];
  }

  /** Tap the audio output: level and the strongest spectral peaks, to check the sound without ears. */
  let analyser = null;
  function audioProbe() {
    const a = app.audio;
    if (!a.ctx) return { error: 'audio not unlocked yet' };
    if (!analyser) {
      analyser = a.ctx.createAnalyser();
      analyser.fftSize = 16384;
      analyser.smoothingTimeConstant = 0;
      a.out.connect(analyser);
    }
    const time = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(time);
    let sum = 0;
    let peak = 0;
    for (const v of time) {
      sum += v * v;
      peak = Math.max(peak, Math.abs(v));
    }
    const spec = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(spec);
    const binHz = a.ctx.sampleRate / analyser.fftSize;
    const peaks = [];
    for (let i = 4; i < 340; i++) {
      if (spec[i] > spec[i - 1] && spec[i] >= spec[i + 1]) peaks.push([+(i * binHz).toFixed(1), Math.round(spec[i])]);
    }
    peaks.sort((x, y) => y[1] - x[1]);
    return {
      rms: +(10 * Math.log10(sum / time.length + 1e-12)).toFixed(1),
      peak: +(20 * Math.log10(peak + 1e-9)).toFixed(1),
      peaks: peaks.slice(0, 5),
      rpm: Math.round(app.sim.rpm),
      state: app.sim.state,
      gear: app.sim.gear,
      kmh: Math.round(app.sim.speedKmh),
    };
  }

  /**
   * Drive frames from a timer. The embedded browser pane issues no animation frames while it is
   * hidden, so this keeps the simulation in real time for audio tests. Testing only.
   */
  let pumpId = 0;
  function pump(on = true) {
    clearInterval(pumpId);
    if (on) pumpId = setInterval(() => stage._frame(performance.now()), 16);
    return on;
  }

  /**
   * Wheel wobble check. Turns each wheel's sampled vertices through a full revolution and
   * measures how far its faces travel sideways, up and forward (a true wheel does not move).
   * "old" = the previous method (car's sideways axis through the bounding-box centre),
   * "now" = the fitted axle the rig uses.
   */
  function wheelRunout() {
    const out = [];
    for (const w of app.car.wheels) {
      const pts = w.samples;
      if (!pts) continue;
      const n = pts.length / 3;
      // old centre: axis-aligned bounding box of the samples
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < pts.length; i++) {
        const k = i % 3;
        if (pts[i] < lo[k]) lo[k] = pts[i];
        if (pts[i] > hi[k]) hi[k] = pts[i];
      }
      const oldCentre = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
      const axle = w.pivot.localToWorld(w.pivot.position.clone().set(1, 0, 0)).sub(w.pivot.getWorldPosition(w.pivot.position.clone()));
      // undo the stance transform: samples were taken before the car was grounded
      const stanceInverse = app.car.stance.matrixWorld.clone().invert();
      axle.transformDirection(stanceInverse);
      const nowCentre = w.pivot.position.toArray();

      // Dial-gauge test: hold a gauge against the tyre's side at one fixed place and turn the
      // wheel about the axis (c, a). The reading is the face position along the axis; it moves
      // only if the wheel's own axis is not the axis it turns about. Returns [face, radial] run-out in mm.
      const measure = (c, a) => {
        // frame square to the axis
        const ux = 0 - a.x * a.y;
        const uy = 1 - a.y * a.y;
        const uz = 0 - a.z * a.y;
        const ul = Math.hypot(ux, uy, uz);
        const u = [ux / ul, uy / ul, uz / ul];
        const v = [a.y * u[2] - a.z * u[1], a.z * u[0] - a.x * u[2], a.x * u[1] - a.y * u[0]];
        const SECTORS = 24;
        const outer = new Float64Array(SECTORS).fill(-Infinity);
        const inner = new Float64Array(SECTORS).fill(Infinity);
        const rim = new Float64Array(SECTORS).fill(-Infinity);
        let rMax = 0;
        const rad = new Float32Array(n);
        for (let i = 0; i < n; i++) {
          const x = pts[i * 3] - c[0];
          const y = pts[i * 3 + 1] - c[1];
          const z = pts[i * 3 + 2] - c[2];
          rad[i] = Math.hypot(x * u[0] + y * u[1] + z * u[2], x * v[0] + y * v[1] + z * v[2]);
          if (rad[i] > rMax) rMax = rad[i];
        }
        for (let i = 0; i < n; i++) {
          const x = pts[i * 3] - c[0];
          const y = pts[i * 3 + 1] - c[1];
          const z = pts[i * 3 + 2] - c[2];
          const pu = x * u[0] + y * u[1] + z * u[2];
          const pv = x * v[0] + y * v[1] + z * v[2];
          const s = Math.floor(((Math.atan2(pv, pu) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS;
          if (rad[i] > rim[s]) rim[s] = rad[i];
          if (rad[i] < 0.8 * rMax) continue; // tyre band only
          const along = x * a.x + y * a.y + z * a.z;
          if (along > outer[s]) outer[s] = along;
          if (along < inner[s]) inner[s] = along;
        }
        const spread = (arr) => Math.max(...arr) - Math.min(...arr);
        return [+(Math.max(spread(outer), spread(inner)) * 1000).toFixed(1), +(spread(rim) * 1000).toFixed(1)];
      };

      out.push({
        wheel: w.pivot.name,
        camberDeg: +w.camberDeg.toFixed(2),
        toeDeg: +w.toeDeg.toFixed(2),
        radius: +w.radius.toFixed(3),
        oldFaceAndRadialRunoutMm: measure(oldCentre, { x: 1, y: 0, z: 0 }),
        nowFaceAndRadialRunoutMm: measure(nowCentre, axle),
      });
    }
    return out;
  }

  /**
   * Per-part wheel check: for every mesh that turns with a wheel, where its own centre lies
   * relative to the axle (mm), how round it is (radial run-out per sector, mm), its radius,
   * and its rotational symmetry (how many times the pattern repeats per turn).
   */
  function wheelParts() {
    const out = [];
    for (const w of app.car.wheels) {
      w.spinner.updateWorldMatrix(true, true);
      const inv = w.spinner.matrixWorld.clone().invert();
      const parts = [];
      w.spinner.traverse((mesh) => {
        if (!mesh.isMesh) return;
        const position = mesh.geometry.getAttribute('position');
        const index = mesh.geometry.getIndex();
        const m = inv.clone().multiply(mesh.matrixWorld);
        const v = w.pivot.position.clone();
        const seen = index ? new Uint8Array(position.count) : null;
        const count = index ? index.count : position.count;
        const SECTORS = 36;
        const rMax = new Float64Array(SECTORS).fill(0);
        const hist = new Float64Array(360).fill(0);
        let yLo = Infinity;
        let yHi = -Infinity;
        let zLo = Infinity;
        let zHi = -Infinity;
        let n = 0;
        for (let i = 0; i < count; i++) {
          const k = index ? index.getX(i) : i;
          if (seen) {
            if (seen[k]) continue;
            seen[k] = 1;
          }
          v.fromBufferAttribute(position, k).applyMatrix4(m);
          n++;
          if (v.y < yLo) yLo = v.y;
          if (v.y > yHi) yHi = v.y;
          if (v.z < zLo) zLo = v.z;
          if (v.z > zHi) zHi = v.z;
          const r = Math.hypot(v.y, v.z);
          const a = Math.atan2(v.z, v.y) + Math.PI;
          const s = Math.min(SECTORS - 1, Math.floor((a / (2 * Math.PI)) * SECTORS));
          if (r > rMax[s]) rMax[s] = r;
          hist[Math.min(359, Math.floor((a / (2 * Math.PI)) * 360))] += r;
        }
        // rotational symmetry: the shift (in degrees) at which the angular pattern best repeats
        let mean = 0;
        for (const h of hist) mean += h / 360;
        let bestOrder = 0;
        let bestScore = 0;
        for (let order = 2; order <= 40; order++) {
          let re = 0;
          let im = 0;
          for (let d = 0; d < 360; d++) {
            const ph = (2 * Math.PI * order * d) / 360;
            re += (hist[d] - mean) * Math.cos(ph);
            im += (hist[d] - mean) * Math.sin(ph);
          }
          const score = Math.hypot(re, im);
          if (score > bestScore) {
            bestScore = score;
            bestOrder = order;
          }
        }
        const filled = [...rMax].filter((r) => r > 0);
        parts.push({
          part: mesh.name.replace(/:corner\d$/, '').slice(0, 26),
          verts: n,
          offMm: [+(((yLo + yHi) / 2) * 1000).toFixed(1), +(((zLo + zHi) / 2) * 1000).toFixed(1)],
          radius: +Math.max(...filled).toFixed(3),
          roundMm: +((Math.max(...filled) - Math.min(...filled)) * 1000).toFixed(1),
          sym: bestOrder,
        });
      });
      out.push({ wheel: w.pivot.name, parts });
    }
    return out;
  }

  /** Layout check: which interface blocks overlap each other or leave the viewport. */
  function layoutAudit() {
    const blocks = {
      brand: '.brand',
      sound: '#btn-sound',
      make: '.info__make',
      name: '.info__name',
      layout: '.info__layout',
      blurb: '.info__blurb',
      specs: '.specs',
      paints: '.paints',
      carnav: '.carnav',
      views: '.views',
      start: '#btn-start',
      horn: '#btn-horn',
      cluster: '.cluster',
      shifter: '.shifter',
      pedals: '.pedals',
      keys: '.keys',
      info: '#btn-info',
    };
    const rects = {};
    for (const [key, selector] of Object.entries(blocks)) {
      const element = document.querySelector(selector);
      if (!element) continue;
      const style = getComputedStyle(element);
      const r = element.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || r.width < 1 || r.height < 1) continue;
      rects[key] = r;
    }
    const overlaps = [];
    const keys = Object.keys(rects);
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = rects[keys[i]];
        const b = rects[keys[j]];
        const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (w > 2 && h > 2) overlaps.push(`${keys[i]}×${keys[j]} ${Math.round(w)}x${Math.round(h)}`);
      }
    }
    const outside = keys.filter((k) => {
      const r = rects[k];
      if (k === 'views' && innerWidth < 900) return r.top < -1 || r.bottom > innerHeight + 1; // scrolls sideways on phones
      return r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1;
    });
    const name = document.querySelector('.info__name');
    return {
      size: `${innerWidth}x${innerHeight}`,
      overlaps,
      outside,
      nameLines: Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight)),
      pageScroll: document.documentElement.scrollWidth > innerWidth + 1 || document.documentElement.scrollHeight > innerHeight + 1,
      freeBand: Math.round(rects.cluster ? rects.cluster.top - (rects.top?.bottom ?? 0) : 0),
    };
  }

  /** Point the camera at one wheel, square on (dTheta 0) or from a little ahead (negative). */
  function wheelView({ radius = 0.2, dTheta = 0, driven = false, size = [1200, 900] } = {}) {
    frame(size[0], size[1], 1);
    stage.setInsets({});
    const near = app.car.wheels.filter((w) => w.pivot.position.x > 0 && (!driven || w.driven));
    const wheel = near.find((w) => w.pivot.position.z > 0) ?? near[0] ?? app.car.wheels[0];
    const target = wheel.pivot.getWorldPosition(wheel.pivot.position.clone());
    stage.rig.snapTo({ theta: Math.PI / 2 + dTheta, phi: 1.5, radius, target });
    return wheel;
  }

  /**
   * Spin check. Turns the wheels at a steady road speed and saves a strip of consecutive frames
   * (what the screen shows) followed by the average of all of them (close to what the eye sees
   * over the same time). A strobing pattern shows up as detail that stands still, or steps the
   * wrong way, from tile to tile.
   */
  async function spinStrip(name = 'spin', { kmh = 60, frames = 4, fps = 60, tile = [600, 450], view = {} } = {}) {
    if (view.shot) {
      frame(tile[0], tile[1], 1);
      stage.rig.snapTo(stage.resolveShot(SHOTS[view.shot]));
    } else {
      wheelView({ driven: true, ...view, size: [tile[0], tile[1]] });
    }
    const dt = 1 / fps;
    const state = { wheelOmega: kmh / 3.6 / app.car.wheelRadius, rollTorque: 0, accel: 0, viewer: stage.camera.position };
    const sheet = document.createElement('canvas');
    sheet.width = tile[0] * (frames + 1);
    sheet.height = tile[1];
    const ctx = sheet.getContext('2d');
    const mean = document.createElement('canvas');
    mean.width = tile[0];
    mean.height = tile[1];
    const mctx = mean.getContext('2d');
    const settle = 24; // let the visible rate reach its steady value first
    const total = Math.max(frames, 16);
    for (let i = -settle; i < total; i++) {
      app.car.update(dt, state, false);
      if (i < 0) continue;
      stage.renderNow();
      if (i < frames) ctx.drawImage(stage.canvas, tile[0] * i, 0);
      mctx.globalAlpha = 1 / (i + 1); // running mean
      mctx.drawImage(stage.canvas, 0, 0);
    }
    ctx.drawImage(mean, tile[0] * frames, 0);
    app.car.update(dt, { wheelOmega: 0, rollTorque: 0, accel: 0 }, false);
    stage.renderNow();
    const blob = await new Promise((resolve) => sheet.toBlob(resolve, 'image/png'));
    const res = await fetch(`/__snap?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
    const wheel = app.car.wheels.find((w) => w.driven);
    return { ...(await res.json()), pattern: wheel.pattern, copies: wheel.blur?.copies ?? 1 };
  }

  /**
   * Real cost of a frame, independent of the display: draws frames back to back and waits for
   * the GPU each time. Returns milliseconds per frame, parked and with the wheels spinning.
   */
  function gpuTime(frames = 40) {
    const gl = stage.renderer.getContext();
    const pixel = new Uint8Array(4);
    const run = (state) => {
      const times = [];
      for (let i = 0; i < frames + 5; i++) {
        app.car.update(1 / 60, state, false);
        const t0 = performance.now();
        stage.renderNow();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // forces the frame to finish
        if (i >= 5) times.push(performance.now() - t0);
      }
      times.sort((a, b) => a - b);
      const r = stage.renderer.info.render;
      return {
        medianMs: +times[times.length >> 1].toFixed(2),
        worstMs: +times[times.length - 1].toFixed(2),
        calls: r.calls,
        triangles: r.triangles,
      };
    };
    const parked = run({ wheelOmega: 0, rollTorque: 0, accel: 0 });
    const spinning = run({ wheelOmega: 60, rollTorque: 0, accel: 0 });
    app.car.update(1 / 60, { wheelOmega: 0, rollTorque: 0, accel: 0 }, false);
    stage.renderNow();
    return { size: [stage.canvas.width, stage.canvas.height], parked, spinning };
  }

  /**
   * Sound check without ears. Runs the engine through every case and measures what comes out:
   * idle, three throttle holds (are the spectral lines where the tachometer says, and which
   * layer plays), a closed throttle from high revs, the rev limiter (cuts per second and how
   * deep the pulling layer dips), and an upshift under power.
   * @param {number} rpmPerHz 20 for a six, 15 for a V8, 10 for a V12
   */
  async function soundCheck(rpmPerHz) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const a = app.audio;
    const r2 = (v) => +v.toFixed(2);
    const mix = () => [a._on, a._off].map((ns) => r2(ns.reduce((sum, n) => sum + n.gain.gain.value, 0)));
    const probe = () => {
      const p = audioProbe();
      const f = p.rpm / rpmPerHz;
      return { rpm: p.rpm, rms: p.rms, peak: p.peak, linesOverFiring: p.peaks.slice(0, 4).map((x) => r2(x[0] / f)), onOff: mix() };
    };
    const out = { loops: [app.sounds.loops.length, app.sounds.loopsOff.length], popBank: app.sounds.pops.length };
    const popBase = a.popCount;
    const pops = () => a.popCount - popBase;
    pump(true);
    if (app.sim.state === 'off') await Promise.race([app.toggleEngine(), wait(3000)]);
    audioProbe();
    await wait((app.sounds.set.start.runAt + 1.0) * 1000);
    const spec = app.sim.spec;
    // pedal position that holds a given speed in neutral (the law lives in the drivetrain)
    const thr = (rpm) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (app.sim.freeRevTarget(mid) < rpm) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    };
    app.setThrottle(0.02);
    await wait(500);
    app.setThrottle(0);
    await wait(3000);
    out.idle = probe();
    out.holds = [];
    for (const share of [0.3, 0.55, 0.85]) {
      app.throttleTarget = thr(spec.idleRpm + share * (spec.redline - spec.idleRpm));
      await wait(2600);
      out.holds.push(probe());
    }
    const popsBeforeLift = pops();
    app.throttleTarget = 0;
    const from = app.sim.rpm;
    const tFall = performance.now();
    await wait(400);
    out.closedThrottle = { ...probe(), fallRpmPerSecond: Math.round((from - app.sim.rpm) / ((performance.now() - tFall) / 1000)) };
    await wait(2600);
    // Pops: none while holding a steady throttle, a burst after lifting from high revs.
    out.pops = { duringHolds: popsBeforeLift, afterLiftFromHighRevs: pops() - popsBeforeLift };
    // ...and none after a gentle rev that never got the exhaust hot.
    const cold = pops();
    app.throttleTarget = thr(spec.idleRpm + 0.25 * (spec.redline - spec.idleRpm));
    await wait(1500);
    app.throttleTarget = 0;
    await wait(1800);
    out.pops.afterGentleRev = pops() - cold;

    // Rev limiter: floor it in neutral.
    app.throttleTarget = 1;
    await wait(1600);
    // Count the cuts from the simulation's own events: polling would miss 40 ms cuts.
    let cuts = 0;
    const onEvent = app.sim.onEvent;
    app.sim.onEvent = (type, detail) => {
      if (type === 'limiter') cuts++;
      onEvent?.(type, detail);
    };
    let lo = Infinity;
    let hi = 0;
    let peakDb = -99;
    const t0 = performance.now();
    while (performance.now() - t0 < 2000) {
      const on = mix()[0];
      lo = Math.min(lo, on);
      hi = Math.max(hi, on);
      await wait(6);
    }
    app.sim.onEvent = onEvent;
    peakDb = audioProbe().peak;
    out.pops.atLimiterIn2s = pops() - (out.pops.duringHolds + out.pops.afterLiftFromHighRevs + out.pops.afterGentleRev);
    out.limiter = { rpm: Math.round(app.sim.rpm), cutsPerSecond: cuts / 2, pullingLayerMinMax: [r2(lo), r2(hi)], peak: peakDb };
    app.throttleTarget = 0;
    await wait(2600);

    // Upshift under power: first gear to the top, then second.
    await app.shift(1);
    await wait(500);
    app.throttleTarget = 1;
    const t1 = performance.now();
    while (app.sim.rpm < spec.redline * 0.86 && performance.now() - t1 < 9000) await wait(20);
    const before = { rpm: Math.round(app.sim.rpm), onOff: mix() };
    app.shift(1);
    let dip = Infinity;
    let offTop = 0;
    const t2 = performance.now();
    while (performance.now() - t2 < 450) {
      const [on, off] = mix();
      dip = Math.min(dip, on);
      offTop = Math.max(offTop, off);
      await wait(5);
    }
    out.pops.total = pops();
    out.upshift = { before, pullingLayerDip: r2(dip), closedLayerTop: r2(offTop), after: { rpm: Math.round(app.sim.rpm), gear: app.sim.gear, onOff: mix() } };
    // Lift after a hard pull in gear: the crackle of the overrun.
    const t3 = performance.now();
    while (app.sim.rpm < spec.redline * 0.82 && performance.now() - t3 < 6000) await wait(20);
    const hot = pops();
    const liftAt = Math.round(app.sim.rpm);
    app.throttleTarget = 0;
    await wait(1600);
    out.pops.afterHardPullInGear = { liftedAtRpm: liftAt, pops: pops() - hot, peak: audioProbe().peak };
    app.throttleTarget = 0;
    app.sim.brake = 1;
    await wait(2500);
    app.sim.brake = 0;
    await app.shift(-1);
    await wait(300);
    await app.shift(-1);
    await wait(500);
    app.toggleEngine();
    await wait(1500);
    pump(false);
    return out;
  }

  /**
   * Sample-exact peak meters on the output, before and after the limiter. An analyser only shows
   * a snapshot and a crack lasts a few milliseconds, so this counts every sample in a worklet.
   */
  let meters = null;
  async function peakMeters() {
    if (meters) return meters;
    const a = app.audio;
    const code = `class PeakMeter extends AudioWorkletProcessor {
      constructor() {
        super();
        this.pk = 0;
        this.over = 0;
        this.port.onmessage = () => {
          this.port.postMessage({ pk: this.pk, over: this.over });
          this.pk = 0;
          this.over = 0;
        };
      }
      process(inputs) {
        for (const c of inputs[0]) {
          for (let i = 0; i < c.length; i++) {
            const v = Math.abs(c[i]);
            if (v > this.pk) this.pk = v;
            if (v >= 1) this.over++;
          }
        }
        return true;
      }
    }
    registerProcessor('peak-meter', PeakMeter);
`;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    await a.ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const make = (source) => {
      const node = new AudioWorkletNode(a.ctx, 'peak-meter', { numberOfInputs: 1, numberOfOutputs: 0 });
      source.connect(node);
      // read and reset
      return () =>
        new Promise((resolve) => {
          node.port.onmessage = (e) => resolve(e.data);
          node.port.postMessage(0);
        });
    };
    // engine: the limiter's output (everything but the cracks); out: what reaches the speakers
    meters = { engine: make(a.limiter), out: make(a.out) };
    return meters;
  }

  /**
   * Exhaust pops without ears. Every crack the player fires is logged (when, bang or not) and the
   * peak meters watch the output, so each case gives a count, the timing and the loudest sample.
   * The cracks go around the limiter, so after the lift the limiter's own output is the engine
   * alone and the difference to the final output is how far the cracks stand over it.
   * Neutral cases: a steady hold and a gentle rev (no pop allowed), a quick stab, a hard blip, the
   * limiter. In gear (inGear = true): an upshift under power and a lift after a hard pull.
   * @param {boolean} inGear run the in-gear cases instead of the neutral ones
   */
  async function popCheck(inGear = false) {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const a = app.audio;
    pump(true);
    if (app.sim.state === 'off') await Promise.race([app.toggleEngine(), wait(3000)]);
    await wait((app.sounds.set.start.runAt + 0.8) * 1000);
    const m = await peakMeters();
    const spec = app.sim.spec;
    const db = (v) => +(20 * Math.log10(v + 1e-9)).toFixed(1);
    const log = [];
    const fire = a._firePop;
    a._firePop = function (strength, when, bang = false) {
      log.push({ t: this.ctx.currentTime, bang });
      return fire.call(this, strength, when, bang);
    };
    const pedalFor = (rpm) => {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2;
        if (app.sim.freeRevTarget(mid) < rpm) lo = mid;
        else hi = mid;
      }
      return (lo + hi) / 2;
    };
    const share = (s) => spec.idleRpm + s * (spec.redline - spec.idleRpm);
    const until = async (test, ms) => {
      const t0 = performance.now();
      while (!test() && performance.now() - t0 < ms) await wait(15);
    };
    const out = { car: app.config?.id, bank: [app.sounds.pops.length, app.sounds.bangs.length] };
    // run(mark): call mark() at the moment the case is about (the lift, the shift). Counts are
    // timed from it and the peaks are read from it on.
    const scene = async (name, run) => {
      await m.engine();
      await m.out();
      const from = log.length;
      let at = a.ctx.currentTime;
      let overs = 0;
      const mark = async () => {
        await m.engine();
        overs += (await m.out()).over;
        at = a.ctx.currentTime;
      };
      const note = (await run(mark)) ?? {};
      const fired = log.slice(from);
      const eng = await m.engine();
      const post = await m.out();
      const after = fired.filter((f) => f.t >= at - 0.02);
      const gaps = after.slice(1).map((f, i) => f.t - after[i].t).sort((p, q) => p - q);
      out[name] = {
        ...note,
        pops: fired.length,
        bangs: fired.filter((f) => f.bang).length,
        firstAfter: after.length ? +(after[0].t - at).toFixed(2) : null,
        lastAfter: after.length ? +(after[after.length - 1].t - at).toFixed(2) : null,
        inFirstHalfSecond: after.filter((f) => f.t - at < 0.5).length,
        medianGapMs: gaps.length ? Math.round(gaps[gaps.length >> 1] * 1000) : null,
        enginePeakDb: db(eng.pk),
        peakOutDb: db(post.pk),
        cracksOverEngineDb: +(db(post.pk) - db(eng.pk)).toFixed(1),
        samplesOverFullScale: overs + post.over,
      };
    };
    try {
      if (!inGear) {
        await scene('steadyHold', async () => {
          app.throttleTarget = pedalFor(share(0.7));
          await wait(2400);
          const rpm = Math.round(app.sim.rpm);
          app.throttleTarget = pedalFor(share(0.68));
          await wait(300);
          return { rpm };
        });
        app.throttleTarget = 0;
        await wait(1800);
        await scene('gentleRev', async () => {
          app.throttleTarget = pedalFor(share(0.25));
          await wait(1200);
          app.throttleTarget = 0;
          await wait(1500);
        });
        await scene('quickStab', async (mark) => {
          app.throttleTarget = 1;
          await wait(350);
          const liftedAtRpm = Math.round(app.sim.rpm);
          app.throttleTarget = 0;
          await mark();
          await wait(1500);
          return { liftedAtRpm };
        });
        await scene('hardBlip', async (mark) => {
          app.throttleTarget = 1;
          await until(() => app.sim.rpm >= spec.redline * 0.85, 1500);
          const liftedAtRpm = Math.round(app.sim.rpm);
          app.throttleTarget = 0;
          await mark();
          await wait(1800);
          return { liftedAtRpm };
        });
        app.throttleTarget = 1;
        await until(() => app.sim.limiting, 2500);
        await scene('limiter2s', async () => {
          await wait(2000);
        });
        await scene('liftFromLimiter', async (mark) => {
          app.throttleTarget = 0;
          await mark();
          await wait(1800);
        });
      } else {
        await app.shift(1);
        await wait(500);
        app.throttleTarget = 1;
        await until(() => app.sim.rpm >= spec.redline * 0.86, 9000);
        await scene('upshift', async (mark) => {
          const atRpm = Math.round(app.sim.rpm);
          await mark();
          app.shift(1);
          await wait(450);
          return { atRpm };
        });
        await until(() => app.sim.rpm >= spec.redline * 0.82, 6000);
        await scene('liftAfterHardPull', async (mark) => {
          const liftedAtRpm = Math.round(app.sim.rpm);
          const gear = app.sim.gear;
          app.throttleTarget = 0;
          await mark();
          await wait(1800);
          return { liftedAtRpm, gear };
        });
        app.sim.brake = 1;
        await wait(2200);
        app.sim.brake = 0;
        await app.shift(-1);
        await wait(250);
        await app.shift(-1);
        await wait(300);
      }
    } finally {
      a._firePop = fire;
      app.throttleTarget = 0;
    }
    return out;
  }

  window.__show = {
    app,
    popCheck,
    snap,
    shot,
    step,
    info,
    frame,
    audioProbe,
    pump,
    wheelRunout,
    wheelParts,
    wheelView,
    spinStrip,
    gpuTime,
    soundCheck,
    layoutAudit,
    SHOTS,
  };
}
