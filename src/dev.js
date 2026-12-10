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

  /** Open the street ride without the interface (checks and captures). */
  async function ride() {
    const t0 = performance.now();
    if (!app.ride?.active) await app.toggleRide();
    const built = Math.round(performance.now() - t0);
    stage.renderNow();
    const r = stage.renderer.info;
    return { builtMs: built, ...app.ride.city.stats, calls: r.render.calls, drawnTriangles: r.render.triangles, geometries: r.memory.geometries, textures: r.memory.textures, heapMB: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null };
  }

  /**
   * Drive by script on the street, frame by frame at a fixed step with the live loop stopped, and
   * log what the car does. Each part: { for: s, gas, brake, steer, hand, drift } (inputs held for
   * that long); `shots: [{ at: s, name, view }]` captures frames on the way; `keep` leaves the
   * live loop stopped afterwards (for captures of the scene as the script left it).
   */
  async function drive(script, { dt = 1 / 60, every = 0.25, shots = [], keep = false } = {}) {
    const r = app.ride;
    const v = r.vehicle;
    const sim = app.sim;
    stage.renderer.setAnimationLoop(null);
    const log = [];
    const deg = (a) => +((a * 180) / Math.PI).toFixed(1);
    let t = 0;
    let next = 0;
    const pending = [...shots].sort((a, b) => a.at - b.at);
    let anom = { jump: 0, yawStep: 0, jolt: 0 };
    try {
      for (const part of script) {
        if (part.drift !== undefined && part.drift !== r.drift) app.hud.h.onDrift();
        r.input.gas = part.gas ?? 0;
        r.input.brake = part.brake ?? 0;
        r.input.steer = part.steer ?? 0;
        r.input.handbrake = part.hand ?? 0;
        const n = Math.round((part.for ?? 1) / dt);
        for (let i = 0; i < n; i++) {
          if (part.line && r.track) {
            // a test driver on a race track: the racing line, 12 m plus a little more with speed
            // ahead, and a speed the bends ahead allow
            const t = r.track;
            const c = t.centre;
            const near = t.nearest(v.x, v.z, r.race?.index ?? -1);
            const kmh = sim.speed * 3.6;
            const ahead = Math.round(10 + sim.speed * 0.45);
            const j = (near.i + ahead) % c.count;
            const tx = c.x[j] + c.nx[j] * t.line[j];
            const tz = c.z[j] + c.nz[j] * t.line[j];
            const want = Math.atan2(tx - v.x, tz - v.z) - v.heading;
            const ang = Math.atan2(Math.sin(want), Math.cos(want));
            r.input.steer = Math.max(-1, Math.min(1, ang * 3.2));
            if (part.keys) {
              // a player on a keyboard: full lock or none, decided after a reaction time
              const want = Math.abs(ang) > (part.dead ?? 0.02) ? Math.sign(ang) : 0;
              r._keyQ = r._keyQ ?? [];
              r._keyQ.push(want);
              const lag = Math.round((part.react ?? 0.12) / dt);
              r.input.steer = r._keyQ.length > lag ? r._keyQ.shift() : 0;
            }
            let vmax = part.kmh ?? 400;
            for (let k = 0; k < 160; k += 4) {
              const q = (near.i + k) % c.count;
              const bend = Math.max(1e-4, Math.abs(c.curv[q]));
              // the speed at that bend, and the room to brake down to it from here
              const vb = Math.sqrt((part.grip ?? 8.5) / bend);
              vmax = Math.min(vmax, Math.sqrt(vb * vb + 2 * 7 * k) * 3.6);
            }
            r.input.gas = kmh < vmax - 4 ? 1 : kmh < vmax ? 0.4 : 0;
            r.input.brake = kmh > vmax + 6 ? Math.min(1, (kmh - vmax) / 25) : 0;
          }
          if (part.auto && r.route) {
            // a test driver: follows the satnav's route 12 m ahead, at town speed, slower in bends
            const route = r.route;
            const target = r._nav.along + 12;
            let k = 0;
            while (k < route.cum.length - 2 && route.cum[k + 1] < target) k++;
            const t = Math.min(1, Math.max(0, (target - route.cum[k]) / (route.cum[k + 1] - route.cum[k] || 1)));
            const tx = route.pts[2 * k] + (route.pts[2 * k + 2] - route.pts[2 * k]) * t;
            const tz = route.pts[2 * k + 1] + (route.pts[2 * k + 3] - route.pts[2 * k + 1]) * t;
            const ang = Math.atan2(Math.sin(Math.atan2(tx - v.x, tz - v.z) - v.heading), Math.cos(Math.atan2(tx - v.x, tz - v.z) - v.heading));
            r.input.steer = Math.max(-1, Math.min(1, ang * 3));
            const want = Math.abs(ang) > 0.25 ? 18 : part.kmh ?? 40;
            const kmh = sim.speed * 3.6;
            r.input.gas = kmh < want ? 0.55 : 0;
            r.input.brake = kmh > want + 8 ? 0.6 : 0;
          }
          const px = v.x, pz = v.z, ph = v.heading, ps = sim.speed;
          const state = app.frame(dt);
          state.viewer = stage.camera.position;
          app.car.update(dt, state, stage.reducedMotion);
          r.afterCar(dt);
          t += dt;
          // what a player would see as a glitch: a jump of the car, a snap of its heading, a jolt
          const moved = Math.hypot(v.x - px, v.z - pz);
          const fair = (Math.max(Math.abs(ps), Math.abs(sim.speed)) + Math.abs(v.vy)) * dt;
          anom.jump = Math.max(anom.jump, moved - fair);
          anom.yawStep = Math.max(anom.yawStep, Math.abs(Math.atan2(Math.sin(v.heading - ph), Math.cos(v.heading - ph))));
          anom.jolt = Math.max(anom.jolt, Math.abs(sim.speed - ps) / dt);
          if (t >= next - 1e-9) {
            next += every;
            const snapA = anom;
            anom = { jump: 0, yawStep: 0, jolt: 0 };
            log.push({
              t: +t.toFixed(2),
              kmh: +(sim.speed * 3.6).toFixed(1),
              gear: sim.gear,
              rpm: Math.round(sim.rpm),
              spin: +sim.spin.toFixed(1),
              slip: deg(v.slip),
              yaw: +v.yawRate.toFixed(2),
              steer: deg(v.steer),
              rear: +v.rearSlide.toFixed(2),
              front: +v.frontSlide.toFixed(2),
              latG: +v.lateral.toFixed(2),
              roll: deg(app.car.body.rotation.z),
              pitch: deg(app.car.body.rotation.x),
              x: +v.x.toFixed(1),
              z: +v.z.toFixed(1),
              hdg: deg(v.heading),
              jump: +snapA.jump.toFixed(2),
              yawStep: deg(snapA.yawStep),
              jolt: +snapA.jolt.toFixed(1),
              hp: r.combat?.player?.health !== undefined ? Math.round(r.combat.player.health) : null,
              wreck: r.combat?.player?.wreck ? 1 : 0,
              bump: +v.bump.toFixed(2),
              edge: v.edge ? 1 : 0,
              off: r.track ? +r.track.nearest(v.x, v.z, r.race?.index ?? -1).d?.toFixed?.(1) || 0 : 0,
            });
          }
          while (pending.length && t >= pending[0].at - 1e-9) {
            const s = pending.shift();
            if (s.view !== undefined) r.view = s.view;
            r._camera(0, false);
            stage.renderNow();
            await snap(s.name);
          }
        }
      }
    } finally {
      r.input.gas = r.input.brake = r.input.steer = r.input.handbrake = 0;
      if (!keep) stage.renderer.setAnimationLoop((time) => stage._frame(time));
    }
    return log;
  }

  /** Camera by hand on the street: eye and look-at in metres, then a capture. */
  async function rideShot(name, eye, look, fov) {
    app.ride.setCamera(eye, look, fov);
    // A photograph's principal point is the middle of the picture: drop the shift the ride gives
    // its camera to keep the car above the dial, or the horizon sits a sixth of the height high.
    const cam = stage.camera;
    const view = cam.view?.enabled ? { ...cam.view } : null;
    cam.clearViewOffset();
    // the picture's own shape (the live view may have reset the camera to the window's)
    cam.aspect = stage.canvas.width / stage.canvas.height;
    cam.updateProjectionMatrix();
    stage.renderNow();
    stage.renderNow(); // the first pass of a new view also fills the shadow map
    const out = await snap(name);
    if (view) cam.setViewOffset(view.fullWidth, view.fullHeight, view.offsetX, view.offsetY, view.width, view.height);
    return out;
  }

  /**
   * Bring a scan into the street scene as it comes (no fitting), hide the drawn city, and say
   * how large it is: the first look at a new scan.
   */
  async function scanLook(id = 'registan', lit = false) {
    const THREE = await import('three');
    const { ALL_SCANS, loadScan } = await import('./ride/scans.js');
    const scan = ALL_SCANS.find((x) => x.id === id);
    if (app._scan) app._scan.root.removeFromParent();
    app._scan = await loadScan(stage.loader, { ...scan, scale: 1, turn: 0, x: 0, y: 0, z: 0, pivot: [0, 0], tiltX: 0, tiltZ: 0, lift: 0 }, { lit, crop: false });
    stage.scene.add(app._scan.root);
    const box = new THREE.Box3().setFromObject(app._scan.root);
    return { min: box.min.toArray().map((v) => +v.toFixed(2)), max: box.max.toArray().map((v) => +v.toFixed(2)), size: box.getSize(new THREE.Vector3()).toArray().map((v) => +v.toFixed(2)) };
  }

  /**
   * Fit the scan loaded by scanLook to the map: find its towers and domes (the high points),
   * and the turn, scale and shift that lay them on the mapped minarets and domes around
   * (cx, cz). Tries every turn and scale in a range and lets the pairs vote for the shift.
   * @returns the transform for SCANS, with how many points agreed and how closely
   */
  async function fitScan(cx = 0, cz = -20, radius = 220, realTop = 33, turns = 25, { scales = [0.8, 1.25], heightTol = 7, scale1 = false } = {}) {
    const THREE = await import('three');
    const root = app._scan.root;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const G = 640;
    const sx = (box.max.x - box.min.x) / G;
    const sz = (box.max.z - box.min.z) / G;
    const height = new Float32Array(G * G).fill(-1e9);
    const v = new THREE.Vector3();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        const ix = Math.min(G - 1, Math.floor((v.x - box.min.x) / sx));
        const iz = Math.min(G - 1, Math.floor((v.z - box.min.z) / sz));
        if (v.y > height[ix + iz * G]) height[ix + iz * G] = v.y;
      }
    });
    const seen = Array.from(height).filter((h) => h > -1e8).sort((p, q) => p - q);
    const ground = seen[Math.floor(seen.length * 0.3)];
    const top = seen[seen.length - 1];
    // high points: the highest cell within 5 cells, at least 45 % of the way up
    const peaks = [];
    const R = 5;
    for (let iz = R; iz < G - R; iz++) {
      for (let ix = R; ix < G - R; ix++) {
        const h = height[ix + iz * G];
        if (h < ground + (top - ground) * 0.45) continue;
        let isMax = true;
        for (let dz = -R; dz <= R && isMax; dz++) for (let dx = -R; dx <= R; dx++) if (height[ix + dx + (iz + dz) * G] > h) { isMax = false; break; }
        if (isMax) peaks.push([box.min.x + (ix + 0.5) * sx, box.min.z + (iz + 0.5) * sz, h - ground]);
      }
    }
    const data = app.ride.data;
    const targets = [];
    for (const part of data.parts) {
      if (part.shape !== 2) continue;
      let x = 0;
      let z = 0;
      for (let i = 0; i < part.outer.length; i += 2) { x += part.outer[i]; z += part.outer[i + 1]; }
      x /= part.outer.length / 2;
      z /= part.outer.length / 2;
      if (Math.hypot(x - cx, z - cz) < radius) targets.push([x, z, part.h]);
    }
    for (const d of data.domes) if (Math.hypot(d.x - cx, d.z - cz) < radius && d.top > 18) targets.push([d.x, d.z, d.top]);
    // scale1: the scan is in metres already (a laser scan)
    const s0 = scale1 ? 1 : realTop / (top - ground);
    let best = { votes: 0 };
    for (let scale = s0 * scales[0]; scale <= s0 * scales[1]; scale += s0 * 0.004) {
      for (let deg = -turns; deg <= turns; deg += 0.25) {
        const a = (deg * Math.PI) / 180;
        const c = Math.cos(a) * scale;
        const sn = Math.sin(a) * scale;
        const votes = new Map();
        for (const pk of peaks) {
          // rotation about +Y as three does it: x' = x cos + z sin, z' = -x sin + z cos
          const px = pk[0] * c + pk[1] * sn;
          const pz = -pk[0] * sn + pk[1] * c;
          for (const t of targets) {
            if (Math.abs(pk[2] * scale - t[2]) > heightTol) continue; // the heights must agree too
            const key = Math.round((t[0] - px) / 2.5) + ',' + Math.round((t[1] - pz) / 2.5);
            votes.set(key, (votes.get(key) || 0) + 1);
          }
        }
        for (const [key, n] of votes) if (n > best.votes) best = { votes: n, scale, deg, key };
      }
    }
    // refine the shift on the agreeing pairs
    const a = (best.deg * Math.PI) / 180;
    const c = Math.cos(a) * best.scale;
    const sn = Math.sin(a) * best.scale;
    const [kx, kz] = best.key.split(',').map(Number);
    let tx = 0;
    let tz = 0;
    let n = 0;
    const pairs = [];
    for (const pk of peaks) {
      const px = pk[0] * c + pk[1] * sn;
      const pz = -pk[0] * sn + pk[1] * c;
      for (const t of targets) {
        if (Math.abs(t[0] - px - kx * 2.5) < 3.5 && Math.abs(t[1] - pz - kz * 2.5) < 3.5 && Math.abs(pk[2] * best.scale - t[2]) <= heightTol) {
          tx += t[0] - px;
          tz += t[1] - pz;
          n++;
          pairs.push([t[0], t[1], px, pz]);
        }
      }
    }
    tx /= n;
    tz /= n;
    const errors = pairs.map((q) => Math.hypot(q[0] - q[2] - tx, q[1] - q[3] - tz)).sort((p, q) => p - q);
    return {
      scale: +best.scale.toFixed(4),
      turn: +a.toFixed(5),
      x: +tx.toFixed(2),
      y: +(-ground * best.scale).toFixed(2),
      z: +tz.toFixed(2),
      peaks: peaks.length,
      targets: targets.length,
      agreeing: n,
      medianErrorM: +errors[errors.length >> 1].toFixed(2),
      worstErrorM: +errors[errors.length - 1].toFixed(2),
      heightGuessScale: +s0.toFixed(3),
    };
  }

  /**
   * Fit the scan loaded by scanLook to the map by SHAPE: the scan's tall parts (walls, portals,
   * domes) against the mapped outlines of the monument around (cx, cz). Tries every turn and a
   * range of scales, slides each to its best place, and keeps the one where the two shapes
   * cover each other best. (Matching towers alone can settle on a quarter turn of a building
   * that is nearly the same from four sides: it did, for the Bibi-Khanym mosque.)
   */
  async function fitShape(cx, cz, radius = 170, realTop = 33, { scales = [0.6, 1.6], tallFrom = 0.25 } = {}) {
    const THREE = await import('three');
    const root = app._scan.root;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const G = 512;
    const sx = (box.max.x - box.min.x) / G;
    const sz = (box.max.z - box.min.z) / G;
    const height = new Float32Array(G * G).fill(-1e9);
    const v = new THREE.Vector3();
    root.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        const ix = Math.min(G - 1, Math.floor((v.x - box.min.x) / sx));
        const iz = Math.min(G - 1, Math.floor((v.z - box.min.z) / sz));
        if (v.y > height[ix + iz * G]) height[ix + iz * G] = v.y;
      }
    });
    const seen = Array.from(height).filter((h) => h > -1e8).sort((p, q) => p - q);
    const ground = seen[Math.floor(seen.length * 0.3)];
    const top = seen[Math.floor(seen.length * 0.9995)];
    // the scan's tall cells (a quarter of the way up and more)
    const tall = [];
    for (let iz = 0; iz < G; iz++) {
      for (let ix = 0; ix < G; ix++) {
        if (height[ix + iz * G] > ground + (top - ground) * tallFrom) tall.push([box.min.x + (ix + 0.5) * sx, box.min.z + (iz + 0.5) * sz]);
      }
    }
    // the map's monument: outlines drawn in parts, and historic outlines, on a 2 m grid
    const data = app.ride.data;
    const C = 2;
    const M = Math.ceil((radius * 2) / C);
    const mask = new Uint8Array(M * M);
    const inRing = (x, z, r) => {
      let inside = false;
      const n = r.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const az = r[i * 2 + 1];
        const bz = r[j * 2 + 1];
        if (az > z !== bz > z && x < ((r[j * 2] - r[i * 2]) * (z - az)) / (bz - az) + r[i * 2]) inside = !inside;
      }
      return inside;
    };
    const shapes = [];
    const near = (r) => Math.hypot(r[0] - cx, r[1] - cz) < radius * 0.9;
    for (const b of data.buildings) if ((b.hasParts || b.kind === 3) && near(b.outer)) shapes.push(b);
    for (const part of data.parts) if (near(part.outer)) shapes.push(part);
    let maskCount = 0;
    for (let iz = 0; iz < M; iz++) {
      for (let ix = 0; ix < M; ix++) {
        const x = cx - radius + (ix + 0.5) * C;
        const z = cz - radius + (iz + 0.5) * C;
        for (const sh of shapes) {
          if (inRing(x, z, sh.outer) && !sh.holes.some((h) => inRing(x, z, h))) {
            mask[ix + iz * M] = 1;
            maskCount++;
            break;
          }
        }
      }
    }
    const stamp = new Int32Array(M * M);
    let stampId = 0;
    // how well a placement lays the tall cells on the mask: both must cover each other
    const score = (pts, scale, ang, tx, tz) => {
      const c = Math.cos(ang) * scale;
      const sn = Math.sin(ang) * scale;
      stampId++;
      let hits = 0;
      let covered = 0;
      for (const q of pts) {
        const x = q[0] * c + q[1] * sn + tx;
        const z = -q[0] * sn + q[1] * c + tz;
        const ix = Math.floor((x - cx + radius) / C);
        const iz = Math.floor((z - cz + radius) / C);
        if (ix < 0 || iz < 0 || ix >= M || iz >= M) continue;
        const k = ix + iz * M;
        if (!mask[k]) continue;
        hits++;
        if (stamp[k] !== stampId) {
          stamp[k] = stampId;
          covered++;
        }
      }
      const precision = hits / pts.length;
      // the scan's cells are finer than the mask's: a full cover stamps nearly every mask cell
      const recall = Math.min(1, covered / maskCount);
      return precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    };
    const coarse = tall.filter((_, i) => i % Math.max(1, Math.floor(tall.length / 900)) === 0);
    const s0 = realTop / (top - ground);
    let best = { f: -1 };
    // a laser scan is in metres already: pass scales [0.97, 1.03] and only its place and turn are sought
    for (let scale = s0 * scales[0]; scale <= s0 * scales[1]; scale *= 1.035) {
      for (let deg = -180; deg < 180; deg += 3) {
        const ang = (deg * Math.PI) / 180;
        // start with the middles laid on each other, then slide
        const c = Math.cos(ang) * scale;
        const sn = Math.sin(ang) * scale;
        let mx = 0;
        let mz = 0;
        for (const q of coarse) {
          mx += q[0] * c + q[1] * sn;
          mz += -q[0] * sn + q[1] * c;
        }
        mx /= coarse.length;
        mz /= coarse.length;
        for (let dz = -24; dz <= 24; dz += 6) {
          for (let dx = -24; dx <= 24; dx += 6) {
            const f = score(coarse, scale, ang, cx - mx + dx, cz - mz + dz);
            if (f > best.f) best = { f, scale, ang, tx: cx - mx + dx, tz: cz - mz + dz };
          }
        }
      }
    }
    // climb from the best with all the cells, in ever smaller steps
    const fine = tall.filter((_, i) => i % Math.max(1, Math.floor(tall.length / 9000)) === 0);
    best.f = score(fine, best.scale, best.ang, best.tx, best.tz);
    for (const step of [1, 0.5, 0.25, 0.12, 0.06]) {
      let moved = true;
      for (let guard = 0; moved && guard < 60; guard++) {
        moved = false;
        const grow = scales[1] - scales[0] > 0.2 ? 0.012 * step : 0;
        for (const [ds, da, dx, dz] of [[1 + grow, 0, 0, 0], [1 - grow, 0, 0, 0], [1, 0.012 * step, 0, 0], [1, -0.012 * step, 0, 0], [1, 0, 3 * step, 0], [1, 0, -3 * step, 0], [1, 0, 0, 3 * step], [1, 0, 0, -3 * step]]) {
          const cand = { scale: best.scale * ds, ang: best.ang + da, tx: best.tx + dx, tz: best.tz + dz };
          // turning and scaling about the monument's middle, not the scan's own origin
          if (ds !== 1 || da !== 0) {
            const c0 = Math.cos(best.ang) * best.scale;
            const s0n = Math.sin(best.ang) * best.scale;
            const c1 = Math.cos(cand.ang) * cand.scale;
            const s1n = Math.sin(cand.ang) * cand.scale;
            // the scan point that sits at (cx, cz) now stays there
            const det = c0 * c0 + s0n * s0n;
            const px = ((cx - best.tx) * c0 - (cz - best.tz) * s0n) / det;
            const pz = ((cx - best.tx) * s0n + (cz - best.tz) * c0) / det;
            cand.tx = cx - (px * c1 + pz * s1n);
            cand.tz = cz - (-px * s1n + pz * c1);
          }
          const f = score(fine, cand.scale, cand.ang, cand.tx, cand.tz);
          if (f > best.f + 1e-5) {
            best = { f, ...cand };
            moved = true;
          }
        }
      }
    }
    return {
      scale: +best.scale.toFixed(4),
      turn: +Math.atan2(Math.sin(best.ang), Math.cos(best.ang)).toFixed(5),
      x: +best.tx.toFixed(2),
      y: +(-ground * best.scale).toFixed(2),
      z: +best.tz.toFixed(2),
      overlap: +best.f.toFixed(3),
      tallCells: tall.length,
      mapCells: maskCount,
      shapes: shapes.length,
      heightGuessScale: +s0.toFixed(3),
    };
  }

  /**
   * The part of a placed scan the city keeps: everything joined to (cx, cz) without crossing a
   * street of the map (the streets stay the map's own, so the car has a level road).
   * Also levels it: real ground slopes a little and the city's ground is flat, so the scan is
   * tipped until its rim is level and lifted until the rim sits just above the ground.
   * Writes _snaps/<id>_region.json: the outline (world metres), the rim height at each corner,
   * the tilt and the lift.
   */
  async function scanRegion(id, cx = 0, cz = -20, cell = 1.5, margin = 4) {
    const THREE = await import('three');
    const root = app._scan.root;
    root.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    const pts = [];
    root.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        pts.push(v.x, v.y, v.z);
      }
    });
    // stray fragments far from the place would stretch the grid: keep the middle 99.8 %
    const xs = [];
    const zs = [];
    for (let i = 0; i < pts.length; i += 3 * 97) {
      xs.push(pts[i]);
      zs.push(pts[i + 2]);
    }
    xs.sort((p, q) => p - q);
    zs.sort((p, q) => p - q);
    const minX = xs[Math.floor(xs.length * 0.001)] - 5;
    const maxX = xs[Math.floor(xs.length * 0.999)] + 5;
    const minZ = zs[Math.floor(zs.length * 0.001)] - 5;
    const maxZ = zs[Math.floor(zs.length * 0.999)] + 5;
    const W = Math.ceil((maxX - minX) / cell);
    const H = Math.ceil((maxZ - minZ) / cell);
    const count = new Uint16Array(W * H);
    const low = new Float32Array(W * H).fill(1e9);
    const high = new Float32Array(W * H).fill(-1e9);
    for (let i = 0; i < pts.length; i += 3) {
      const ix = Math.floor((pts[i] - minX) / cell);
      const iz = Math.floor((pts[i + 2] - minZ) / cell);
      if (ix < 0 || iz < 0 || ix >= W || iz >= H) continue;
      count[ix + iz * W]++;
      if (pts[i + 1] < low[ix + iz * W]) low[ix + iz * W] = pts[i + 1];
      if (pts[i + 1] > high[ix + iz * W]) high[ix + iz * W] = pts[i + 1];
    }
    const lows = Array.from(low).filter((h) => h < 1e8).sort((p, q) => p - q);
    const groundRef = lows[Math.floor(lows.length * 0.3)];
    const occ = new Uint8Array(W * H);
    for (let z = 1; z < H - 1; z++) {
      for (let x = 1; x < W - 1; x++) {
        let n = 0;
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (count[x + dx + (z + dz) * W]) n++;
        occ[x + z * W] = count[x + z * W] || n >= 5 ? 1 : 0;
      }
    }
    const blocked = new Uint8Array(W * H);
    for (const r of app.ride.data.roads) {
      if (r.kind > 4) continue;
      const half = r.width / 2 + margin;
      for (let i = 0; i < r.pts.length / 2 - 1; i++) {
        const ax = r.pts[i * 2];
        const az = r.pts[i * 2 + 1];
        const bx = r.pts[i * 2 + 2];
        const bz = r.pts[i * 2 + 3];
        const x0 = Math.floor((Math.min(ax, bx) - half - minX) / cell);
        const x1 = Math.ceil((Math.max(ax, bx) + half - minX) / cell);
        const z0 = Math.floor((Math.min(az, bz) - half - minZ) / cell);
        const z1 = Math.ceil((Math.max(az, bz) + half - minZ) / cell);
        const dx = bx - ax;
        const dz = bz - az;
        const l2 = dx * dx + dz * dz || 1;
        for (let z = Math.max(0, z0); z < Math.min(H, z1); z++) {
          for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) {
            const px = minX + (x + 0.5) * cell;
            const pz = minZ + (z + 0.5) * cell;
            const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
            // a street cuts ground, never the monument itself (a mapped line can run a few metres
            // through a wall: it cut a slice off the Bibi-Khanym's dome)
            if (Math.hypot(px - ax - dx * t, pz - az - dz * t) < half && high[x + z * W] - groundRef < 6) blocked[x + z * W] = 1;
          }
        }
      }
    }
    let keep = new Uint8Array(W * H);
    const stack = [Math.floor((cx - minX) / cell) + Math.floor((cz - minZ) / cell) * W];
    while (stack.length) {
      const k = stack.pop();
      if (k < 0 || k >= W * H || keep[k] || !occ[k] || blocked[k]) continue;
      keep[k] = 1;
      const x = k % W;
      if (x > 0) stack.push(k - 1);
      if (x < W - 1) stack.push(k + 1);
      stack.push(k - W, k + W);
    }
    // tidy the rim: a cell follows the majority around it (twice), so no one-cell spikes or pin holes
    for (let pass = 0; pass < 2; pass++) {
      const nextKeep = new Uint8Array(W * H);
      for (let z = 1; z < H - 1; z++) {
        for (let x = 1; x < W - 1; x++) {
          let n = 0;
          for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) n += keep[x + dx + (z + dz) * W];
          nextKeep[x + z * W] = n >= 5 ? 1 : 0;
        }
      }
      keep = nextKeep;
    }
    const at = (x, z) => (x >= 0 && z >= 0 && x < W && z < H ? keep[x + z * W] : 0);

    // level it: a plane through the rim's ground, then tip and lift
    const rimCells = [];
    for (let z = 1; z < H - 1; z++) {
      for (let x = 1; x < W - 1; x++) {
        if (!keep[x + z * W] || low[x + z * W] > 1e8) continue;
        if (at(x - 2, z) && at(x + 2, z) && at(x, z - 2) && at(x, z + 2)) continue; // not on the rim
        rimCells.push([minX + (x + 0.5) * cell - cx, minZ + (z + 0.5) * cell - cz, low[x + z * W]]);
      }
    }
    const fitPlane = (samples) => {
      // least squares h = a x + b z + c
      let sxx = 0, sxz = 0, szz = 0, sx = 0, sz = 0, sxh = 0, szh = 0, sh = 0;
      const n = samples.length;
      for (const [x, z, h] of samples) {
        sxx += x * x; sxz += x * z; szz += z * z; sx += x; sz += z; sxh += x * h; szh += z * h; sh += h;
      }
      const m = [[sxx, sxz, sx], [sxz, szz, sz], [sx, sz, n]];
      const r = [sxh, szh, sh];
      const det = (q) => q[0][0] * (q[1][1] * q[2][2] - q[1][2] * q[2][1]) - q[0][1] * (q[1][0] * q[2][2] - q[1][2] * q[2][0]) + q[0][2] * (q[1][0] * q[2][1] - q[1][1] * q[2][0]);
      const d = det(m);
      const col = (k) => m.map((row, i) => row.map((val, j) => (j === k ? r[i] : val)));
      return [det(col(0)) / d, det(col(1)) / d, det(col(2)) / d];
    };
    let plane = fitPlane(rimCells);
    // once more without what stands above the ground (hedges, parapets at the rim)
    const resid = rimCells.map((q) => q[2] - (plane[0] * q[0] + plane[1] * q[1] + plane[2])).sort((p, q) => p - q);
    const cut = resid[Math.floor(resid.length * 0.7)];
    plane = fitPlane(rimCells.filter((q) => q[2] - (plane[0] * q[0] + plane[1] * q[1] + plane[2]) <= cut));
    const level = (x, z, h) => h - (plane[0] * (x - cx) + plane[1] * (z - cz) + plane[2]);
    const rimLevels = rimCells.map((q) => level(q[0] + cx, q[1] + cz, q[2])).sort((p, q) => p - q);
    // half of the rim's ground a little above the city's ground, half a little below: the
    // smallest step all round (the 3 % lowest are steps down and ditches, the top are hedges)
    const lift = +(0.08 - rimLevels[Math.floor(rimLevels.length * 0.2)]).toFixed(3);

    // outline: edges between kept and not kept, walked with the kept side on the left; at a
    // corner where two outlines touch, take the sharpest left turn, so every loop stays simple
    const outs = new Map();
    const key = (x, z) => x + z * (W + 1);
    const edge = (a, b) => {
      if (!outs.has(a)) outs.set(a, []);
      outs.get(a).push(b);
    };
    for (let z = 0; z < H; z++) {
      for (let x = 0; x < W; x++) {
        if (!keep[x + z * W]) continue;
        if (!at(x, z - 1)) edge(key(x, z), key(x + 1, z));
        if (!at(x + 1, z)) edge(key(x + 1, z), key(x + 1, z + 1));
        if (!at(x, z + 1)) edge(key(x + 1, z + 1), key(x, z + 1));
        if (!at(x - 1, z)) edge(key(x, z + 1), key(x, z));
      }
    }
    const xy = (k) => [k % (W + 1), Math.floor(k / (W + 1))];
    let rim = [];
    for (const first of [...outs.keys()]) {
      while (outs.get(first)?.length) {
        const loop = [first];
        let prev = null;
        let k = first;
        for (let guard = 0; guard < 4 * W * H; guard++) {
          const list = outs.get(k);
          if (!list || !list.length) break;
          let pick = 0;
          if (list.length > 1 && prev !== null) {
            const [px, pz] = xy(prev);
            const [kx, kz] = xy(k);
            let bestTurn = -Infinity;
            list.forEach((cand, i) => {
              const [nx, nz] = xy(cand);
              const turn = (kx - px) * (nz - kz) - (kz - pz) * (nx - kx);
              if (turn > bestTurn) {
                bestTurn = turn;
                pick = i;
              }
            });
          }
          const nextK = list.splice(pick, 1)[0];
          prev = k;
          k = nextK;
          if (k === first) break;
          loop.push(k);
        }
        if (loop.length > rim.length) rim = loop;
      }
    }
    let ring = rim.map((k) => [minX + (k % (W + 1)) * cell, minZ + Math.floor(k / (W + 1)) * cell]);
    const simplify = (line, tol) => {
      const keepPt = new Uint8Array(line.length);
      keepPt[0] = keepPt[line.length - 1] = 1;
      const st = [[0, line.length - 1]];
      while (st.length) {
        const [i, j] = st.pop();
        let worst = 0;
        let w = -1;
        const dx = line[j][0] - line[i][0];
        const dz = line[j][1] - line[i][1];
        const l2 = dx * dx + dz * dz || 1;
        for (let k = i + 1; k < j; k++) {
          const t = Math.max(0, Math.min(1, ((line[k][0] - line[i][0]) * dx + (line[k][1] - line[i][1]) * dz) / l2));
          const d = Math.hypot(line[k][0] - line[i][0] - dx * t, line[k][1] - line[i][1] - dz * t);
          if (d > worst) {
            worst = d;
            w = k;
          }
        }
        if (worst > tol) {
          keepPt[w] = 1;
          st.push([i, w], [w, j]);
        }
      }
      return line.filter((_, k) => keepPt[k]);
    };
    const full = ring.length;
    const half = Math.floor(ring.length / 2);
    ring = [...simplify(ring.slice(0, half + 1), 2).slice(0, -1), ...simplify([...ring.slice(half), ring[0]], 2).slice(0, -1)];
    // rim height at each corner after levelling: the lowest tenth of what lies within nine
    // metres inside (ground, not the hedge or the tree that stands on the rim)
    const heights = ring.map(([x, z]) => {
      const ix = Math.floor((x - minX) / cell);
      const iz = Math.floor((z - minZ) / cell);
      const near = [];
      for (let dz = -6; dz <= 6; dz++) {
        for (let dx = -6; dx <= 6; dx++) {
          const k = ix + dx + (iz + dz) * W;
          if (ix + dx >= 0 && iz + dz >= 0 && ix + dx < W && iz + dz < H && keep[k] && low[k] < 1e8) {
            near.push(level(minX + (ix + dx + 0.5) * cell, minZ + (iz + dz + 0.5) * cell, low[k]) + lift);
          }
        }
      }
      near.sort((p, q) => p - q);
      return near.length ? +near[Math.floor(near.length * 0.1)].toFixed(2) : 0;
    });
    let area = 0;
    for (let i = 0; i < keep.length; i++) area += keep[i];
    let signed = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) signed += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    const out = {
      id,
      pivot: [cx, cz],
      // tip about the pivot: three's rotation.x and rotation.z of the outer group
      tiltX: +plane[1].toFixed(5),
      tiltZ: +(-plane[0]).toFixed(5),
      lift,
      ring: ring.map((q) => [+q[0].toFixed(1), +q[1].toFixed(1)]),
      heights,
    };
    await fetch('/__snap?name=' + id + '_region&ext=json', { method: 'POST', body: JSON.stringify(out) });
    const sorted = [...heights].sort((p, q) => p - q);
    return {
      areaM2: Math.round(area * cell * cell),
      ringAreaM2: Math.round(Math.abs(signed) / 2),
      rimPoints: full,
      corners: ring.length,
      slopePercent: [+(plane[0] * 100).toFixed(2), +(plane[1] * 100).toFixed(2)],
      lift,
      rimHeights: { min: sorted[0], median: sorted[sorted.length >> 1], max: sorted[sorted.length - 1] },
    };
  }

  /** Apply a fitted transform to the scan on show, and capture it from above over the map. */
  async function scanPlace(t) {
    const { place } = await import('./ride/scans.js');
    place(app._scan.root, t);
    stage.renderNow();
    return t;
  }

  window.__show = {
    app,
    fitScan,
    fitShape,
    scanRegion,
    scanPlace,
    scanLook,
    ride,
    rideShot,
    drive,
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
