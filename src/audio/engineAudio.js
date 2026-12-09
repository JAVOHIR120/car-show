// Sample-based engine sound: real recordings only.
//   start one-shot  ->  cross-faded rpm loops (each a real recording of that engine speed, pitched
//   a few percent to follow the tachometer)  ->  stop one-shot. Plus horn (attack, sustained loop,
//   natural release) and gear-shift clicks.
//
// Two layers of loops where the set has them:
//   on  : the engine pulling (cut from real acceleration ramps or throttle holds)
//   off : the engine on a closed throttle (cut from the real deceleration that followed)
// The throttle moves the mix between them. A rev-limiter cut and the torque cut of an upshift are
// what they are in the car, a moment of closed throttle, so they are played as a fast dip into
// the off layer. Sets with one layer fall back to a low-pass that closes with the throttle.
//
// Exhaust pops are the car's own cracks, lifted out of its recordings. They fire where a real
// exhaust fires them: unburnt fuel reaches a hot exhaust when the throttle shuts after a hard
// pull, at the ignition cut of an upshift and at the limiter. The player keeps a "charge" that
// builds while the engine pulls at high revs and is spent pop by pop, so a lift after a long pull
// crackles for a second and a lift after a gentle one does nothing.
// The owner wants them aggressive (2026-11-28): they are played harder than recorded (the set's
// `gain`), and a lift after a hard pull and every upshift under power open with a bang (one of the
// loudest cracks at full size). They meet the engine only at the last peak limiter, set so high
// that it touches nothing but a crack landing on an engine peak.

import { fetchAsset } from '../assetUrl.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const HANDOVER = 0.38; // seconds of cross-fade from the start take to the loops
// Loudness. Every loop is stored at one level; the set also says how loud the engine really was
// at each speed (levelDb, from the take). The player follows that curve, a little compressed so
// the idle stays audible on small speakers, and puts the loudest point at TOP_LEVEL.
const TOP_LEVEL = 3.16; // times the stored loop level: about -16 dBFS RMS at full revs, full load
const LEVEL_SQUASH = 0.6; // share of the real dB range that is kept...
const LEVEL_RANGE = 14; // ...but never more than this many dB between the idle and the top
const LOAD_BOOST = 0.35; // one-layer sets only: open throttle is this much louder than closed
// Output stage (rebuilt 2026-12-10, the owner: the car sounds were not clear and the pops were
// awful). Measured on the old stage: a compressor at -8 dB with its automatic make-up gain (+3.3 dB
// on everything) feeding a soft clipper whose bend began at 0.7, so the engine's own peaks and
// every crack were bent over, without oversampling (aliased, harsh). Now every bus meets in one
// peak limiter set high (-1.5 dBFS, ratio 20, 1 ms), which only catches the rare stack of a crack
// on an engine peak, and the clipper is a last safety that stays a straight line to 0.94.
const LIMIT_DB = -1.5;
const GUARD_KNEE = 0.94; // -0.5 dBFS
const GUARD_TOP = 0.995;
const GUARD_RANGE = 2; // input range the curve covers (a WaveShaper clamps beyond its curve)
// Cracks are capped at these peaks (before the volume): a bang, an ordinary crack.
const BANG_PEAK = 0.8;
const CRACK_PEAK = 0.66;

function guardCurve() {
  const n = 8193;
  const curve = new Float32Array(n);
  const bend = GUARD_TOP - GUARD_KNEE;
  for (let i = 0; i < n; i++) {
    const x = ((i / (n - 1)) * 2 - 1) * GUARD_RANGE;
    const a = Math.abs(x);
    curve[i] = a <= GUARD_KNEE ? x : Math.sign(x) * (GUARD_KNEE + bend * Math.tanh((a - GUARD_KNEE) / bend));
  }
  return curve;
}

/** Decode before any user gesture: an OfflineAudioContext is not bound by autoplay rules. */
let decoder = null;
function decode(arrayBuffer) {
  decoder ??= new OfflineAudioContext(2, 1, 48000);
  return decoder.decodeAudioData(arrayBuffer);
}

async function fetchBuffer(url) {
  const res = await fetchAsset(url);
  return decode(await res.arrayBuffer());
}

/** Fetch and decode every file of a sound set. Buffers are context independent. */
export async function loadSoundSet(set, baseUrl, onProgress) {
  const jobs = [];
  const add = (target, key, file) => jobs.push(fetchBuffer(`${baseUrl}/${file}`).then((b) => (target[key] = b)));
  const out = {
    set,
    loops: set.loops.map((l) => ({ ...l, buffer: null })),
    loopsOff: (set.loopsOff ?? []).map((l) => ({ ...l, buffer: null })),
    shifts: [],
  };
  out.pops = (set.pops?.files ?? []).map((p) => ({ ...p, buffer: null }));
  out.loops.forEach((l) => add(l, 'buffer', l.file));
  out.loopsOff.forEach((l) => add(l, 'buffer', l.file));
  out.pops.forEach((p) => add(p, 'buffer', p.file));
  if (set.start) add(out, 'start', set.start.file);
  if (set.stop) add(out, 'stop', set.stop.file);
  if (set.horn) add(out, 'horn', set.horn.file);
  (set.shifts ?? []).forEach((s, i) => add(out.shifts, i, s.file));
  let done = 0;
  await Promise.all(jobs.map((j) => j.then(() => onProgress?.(++done / jobs.length))));
  // Peak of every pop, so a hard-played one can be held just under full scale.
  for (const p of out.pops) {
    let pk = 0;
    for (let c = 0; c < p.buffer.numberOfChannels; c++) {
      const d = p.buffer.getChannelData(c);
      for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > pk) pk = Math.abs(d[i]);
    }
    p.peak = pk || 1;
  }
  // The loudest half of the bank: what a bang is made of.
  const byLevel = [...out.pops].sort((a, b) => b.levelDb - a.levelDb);
  out.bangs = byLevel.slice(0, Math.max(1, Math.ceil(byLevel.length / 2)));
  return out;
}

/** Linear gains for a list of loops: the real level, never falling with the revs, compressed. */
function levelGains(loops, squash) {
  const db = loops.map((l) => Math.max(0, l.levelDb ?? 0));
  for (let i = 1; i < db.length; i++) db[i] = Math.max(db[i], db[i - 1]);
  return db.map((d) => Math.pow(10, (squash * d) / 20));
}

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.sounds = null;
    this.volume = 0.9;
    this.muted = false;
    this.state = 'off'; // off | starting | running | stopping
    this._on = []; // loop nodes of the pulling layer
    this._off = []; // loop nodes of the closed-throttle layer (empty for one-layer sets)
    this._layers = { on: [], off: [] };
    this._startNode = null;
    this._stopNode = null; // the shutdown take while it rings off
    this._horn = null;
    this._handedOver = false;
    this._shiftIndex = 0;
    this._levels = null;
    this._wasCut = false;
    this._charge = 0; // 0..1: how much there is to burn in the exhaust
    this._popClock = 0;
    this._lastPop = null;
    this._pedalWas = 0;
    this.bangCount = 0;
    this.popCount = 0; // pops fired since the page loaded (for the checks)
  }

  /** Must run inside a user gesture the first time. */
  async unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? window.webkitAudioContext;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      const c = this.ctx;
      // engine, fx, rivals -> master -> cabin --+
      // exhaust cracks      -> popBus -> popCabin +-> limiter -> guard -> out -> speakers
      // menu sounds         -> uiBus -------------+
      this.master = c.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.limiter = c.createDynamicsCompressor();
      this.limiter.threshold.value = LIMIT_DB;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.001;
      this.limiter.release.value = 0.1;
      this.guardIn = c.createGain();
      this.guardIn.gain.value = 1 / GUARD_RANGE;
      this.out = c.createWaveShaper(); // the last node: checks tap the sound here
      this.out.curve = guardCurve();
      this.out.oversample = '4x';
      // The cabin: from the driver's seat the body damps the top of the engine and the exhaust
      // (more the higher the pitch) without taking the detail away: a shelf down from 1.4 kHz and
      // a gentle roll-off above 7 kHz. (It was a 2.3 kHz low-pass: everything sounded muffled.)
      const cabin = () => {
        const shelf = c.createBiquadFilter();
        shelf.type = 'highshelf';
        shelf.frequency.value = 1400;
        shelf.gain.value = 0;
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 20000;
        lp.Q.value = 0.5;
        shelf.connect(lp);
        return { input: shelf, shelf, lp, output: lp };
      };
      this.cabin = cabin();
      this.popCabin = cabin();
      this.master.connect(this.cabin.input);
      this.cabin.output.connect(this.limiter);
      this.limiter.connect(this.guardIn).connect(this.out).connect(c.destination);
      this.popBus = c.createGain(); // follows the volume, like the master
      this.popBus.gain.value = this.muted ? 0 : this.volume;
      this.popBus.connect(this.popCabin.input);
      this.popCabin.output.connect(this.limiter);
      this.uiBus = c.createGain(); // menu sounds: not through the cabin
      this.uiBus.gain.value = this.muted ? 0 : this.volume;
      this.uiBus.connect(this.limiter);

      // One-layer sets run through a low-pass that opens with the throttle.
      this.loopBus = c.createGain();
      this.loopBus.gain.value = 0;
      this.loadFilter = c.createBiquadFilter();
      this.loadFilter.type = 'lowpass';
      this.loadFilter.frequency.value = 4500;
      this.loadFilter.Q.value = 0.4;
      this.loopBus.connect(this.loadFilter).connect(this.master);

      this.shotBus = c.createGain(); // start / stop takes
      this.shotBus.gain.value = this._levels?.idle ?? 1;
      this.shotBus.connect(this.master);
      this.fxBus = c.createGain(); // horn, shifts
      this.fxBus.connect(this.master);
    }
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  setSounds(sounds) {
    this.hardStop();
    this.sounds = sounds;
    this._levels = null;
    this._layers = { on: [], off: [] };
    if (!sounds) return;
    const on = sounds.loops;
    // Closed-throttle layer: the recorded decelerations, with the low end of the pulling layer
    // underneath them (a deceleration is rarely recorded all the way down to the idle).
    let off = [];
    if (sounds.loopsOff.length) {
      const first = sounds.loopsOff[0].rpm;
      off = [...on.filter((l) => l.rpm < first * 0.92), ...sounds.loopsOff];
    }
    this._layers = { on, off };
    const range = Math.max(...on.map((l) => l.levelDb ?? 0), 1);
    const squash = Math.min(LEVEL_SQUASH, LEVEL_RANGE / range);
    const gOn = levelGains(on, squash);
    const gOff = levelGains(off, squash);
    // A closed throttle is never louder than an open one at the same speed.
    const at = (rpm) => {
      let i = 0;
      while (i < on.length - 2 && rpm >= on[i + 1].rpm) i++;
      const j = Math.min(i + 1, on.length - 1);
      const x = j === i ? 0 : clamp((rpm - on[i].rpm) / (on[j].rpm - on[i].rpm), 0, 1);
      return gOn[i] + (gOn[j] - gOn[i]) * x;
    };
    for (let i = 0; i < off.length; i++) gOff[i] = Math.min(gOff[i], at(off[i].rpm));
    const top = gOn[gOn.length - 1] * (off.length ? 1 : 1 + LOAD_BOOST);
    // The idle sits where the start and stop takes sit, so the hand-over keeps its level.
    this._levels = { on: gOn, off: gOff, idle: TOP_LEVEL / top, squash };
    this._charge = 0;
    if (this.ctx) this.shotBus.gain.value = this._levels.idle;
  }

  get ready() {
    return !!(this.ctx && this.sounds);
  }

  /** 0: outside the car, 1: in the driver's seat (the engine heard through the body). */
  setCabin(amount) {
    if (!this.ctx || this._cabinWas === amount) return;
    this._cabinWas = amount;
    const now = this.ctx.currentTime;
    for (const [f, k] of [[this.cabin, 1], [this.popCabin, 1.15]]) {
      f.shelf.gain.setTargetAtTime(amount ? -9 * k : 0, now, 0.08);
      f.lp.frequency.setTargetAtTime(amount ? 7000 / k : 20000, now, 0.08);
    }
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1);
    this._applyMaster();
  }

  setMuted(m) {
    this.muted = m;
    this._applyMaster();
  }

  _applyMaster() {
    if (!this.ctx) return;
    const v = this.muted ? 0 : this.volume;
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
    this.popBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
    this.uiBus.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  // --- engine ---------------------------------------------------------------------------

  /**
   * Play the real start take and spin the loops up silently underneath it.
   * @param {number} offset seconds already elapsed since the start button was pressed
   */
  start(offset = 0) {
    if (!this.ready || this.state === 'starting' || this.state === 'running') return;
    const c = this.ctx;
    const t = c.currentTime + 0.01;
    // Restarting while the last shutdown still rings: duck that tail under the starter.
    this._endStopTake(0.12);
    this.state = 'starting';
    this._handedOver = false;

    this._spawnLoops(t);
    this.loopBus.gain.cancelScheduledValues(t);
    this.loopBus.gain.setValueAtTime(0, t);

    const duration = this.sounds.start.duration;
    if (offset > duration - 1) {
      // Audio was released too late for the take: join on the loops.
      this._handedOver = true;
      this.loopBus.gain.linearRampToValueAtTime(1, t + 0.25);
      return;
    }
    const node = c.createBufferSource();
    node.buffer = this.sounds.start;
    const g = c.createGain();
    g.gain.setValueAtTime(offset > 0.02 ? 0 : 1, t);
    if (offset > 0.02) g.gain.linearRampToValueAtTime(1, t + 0.06);
    node.connect(g).connect(this.shotBus);
    node.start(t, Math.max(0, offset));
    this._startNode = { node, gain: g, startedAt: t - offset, duration };
  }

  /** Called when the simulation reports the engine as running. */
  markRunning() {
    if (this.state === 'starting') this.state = 'running';
  }

  /**
   * Hand over from the start take to the loops. Happens by itself near the end of the take,
   * or earlier, the moment the driver touches the throttle or the gearbox.
   */
  handover(fade = HANDOVER) {
    // Never while the starter is still cranking: the take carries that sound, the loops do not.
    if (this._handedOver || !this._startNode || this.state !== 'running') return;
    this._handedOver = true;
    const c = this.ctx;
    const t = c.currentTime;
    const s = this._startNode;
    // Equal-power pair: the two idles are different takes (uncorrelated).
    // A value curve may not overlap any other event, so nothing else is scheduled at t.
    s.gain.gain.cancelScheduledValues(t);
    s.gain.gain.setValueCurveAtTime(curve((x) => Math.cos((x * Math.PI) / 2)), t, fade);
    this.loopBus.gain.cancelScheduledValues(t);
    this.loopBus.gain.setValueCurveAtTime(curve((x) => Math.sin((x * Math.PI) / 2)), t, fade);
    s.node.stop(t + fade + 0.05);
    this._startNode = null;
  }

  /** Engine off: loops out, the real shutdown take in. */
  stop() {
    if (!this.ready || (this.state !== 'running' && this.state !== 'starting')) return;
    const c = this.ctx;
    const t = c.currentTime;
    this.state = 'stopping';
    const fade = 0.14;

    if (this._startNode) {
      const s = this._startNode;
      s.gain.gain.cancelScheduledValues(t);
      s.gain.gain.setTargetAtTime(0, t, fade / 4);
      s.node.stop(t + fade + 0.1);
      this._startNode = null;
    }
    this.loopBus.gain.cancelScheduledValues(t);
    this.loopBus.gain.setTargetAtTime(0, t, fade / 4);
    for (const n of [...this._on, ...this._off]) n.source.stop(t + fade + 0.15);
    this._on = [];
    this._off = [];

    // The shutdown take starts just before the ignition cut, so OFF answers at once.
    const offAt = this.sounds.set.stop.offAt;
    const lead = 0.32;
    const node = c.createBufferSource();
    node.buffer = this.sounds.stop;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + fade);
    node.connect(g).connect(this.shotBus);
    node.start(t, Math.max(0, offAt - lead));
    this._stopNode = { node, gain: g };
    node.onended = () => {
      if (this._stopNode?.node !== node) return; // an older take, already replaced
      this._stopNode = null;
      if (this.state === 'stopping') this.state = 'off';
    };
    return lead; // seconds until the engine actually dies in the take
  }

  /** Fade out what is left of the shutdown take. */
  _endStopTake(fade) {
    const s = this._stopNode;
    if (!s) return;
    this._stopNode = null;
    const t = this.ctx.currentTime;
    s.gain.gain.cancelScheduledValues(t);
    s.gain.gain.setTargetAtTime(0, t, fade / 4);
    s.node.stop(t + fade + 0.05);
  }

  /** Silence everything immediately (car swap, page hidden for good). */
  hardStop() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    // Everything leaves through a short fade: a hard cut clicks.
    for (const n of [...this._on, ...this._off]) n.source.stop(t + 0.09);
    this._on = [];
    this._off = [];
    if (this._startNode) {
      const s = this._startNode;
      s.gain.gain.cancelScheduledValues(t);
      s.gain.gain.setTargetAtTime(0, t, 0.012);
      s.node.stop(t + 0.09);
    }
    this._startNode = null;
    this._endStopTake(0.06);
    this.loopBus.gain.cancelScheduledValues(t);
    this.loopBus.gain.setTargetAtTime(0, t, 0.012);
    this.hornUp(true);
    this.state = 'off';
  }

  _spawnLoops(t) {
    const c = this.ctx;
    const spawn = (l) => {
      const source = c.createBufferSource();
      source.buffer = l.buffer;
      source.loop = true;
      source.loopStart = l.loopStart;
      source.loopEnd = l.loopEnd;
      const gain = c.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(this.loopBus);
      source.start(t, l.loopStart);
      return { source, gain, rpm: l.rpm };
    };
    this._on = this._layers.on.map(spawn);
    this._off = this._layers.off.map(spawn);
    this._wasCut = false;
  }

  /** Cross-fade one layer to an engine speed. `share` is the layer's part of the mix. */
  _mix(nodes, gains, rpm, idle, share, t, tau) {
    let i = 0;
    while (i < nodes.length - 2 && rpm >= nodes[i + 1].rpm) i++;
    const lo = nodes[i];
    const j = Math.min(i + 1, nodes.length - 1);
    const hi = nodes[j];
    const x = hi === lo ? 0 : clamp((rpm - lo.rpm) / (hi.rpm - lo.rpm), 0, 1);
    // Equal power between neighbours: two recordings never line up in phase.
    const wLo = Math.cos((x * Math.PI) / 2);
    const wHi = Math.sin((x * Math.PI) / 2);
    const level = this._levels.idle * (gains[i] + (gains[j] - gains[i]) * x) * share;
    for (let n = 0; n < nodes.length; n++) {
      const node = nodes[n];
      const w = node === lo ? wLo : node === hi ? wHi : 0;
      node.gain.gain.setTargetAtTime(w * level, t, tau);
      // Every loop is pitched to the current rpm, so the pair stays in tune while it cross-fades.
      const rate = clamp(Math.max(rpm, idle * 0.6) / node.rpm, 0.5, 3);
      node.source.playbackRate.setTargetAtTime(rate, t, 0.018);
    }
  }

  /**
   * Follow the tachometer. Called every frame while the engine runs.
   * @param {number} rpm
   * @param {number} load 0..1 how hard the engine is pulling
   * @param {number} redline
   * @param {false|'limiter'|'shift'} cut fuel or ignition cut right now
   * @param {number} pedal 0..1 the throttle itself (the load lags it by a tenth of a second)
   */
  update(rpm, load, redline, cut = false, pedal = load) {
    if (!this._on.length) return;
    const t = this.ctx.currentTime;
    const idle = this._on[0].rpm;
    this._pops(rpm, cut ? 0 : clamp(Math.max(load, pedal * 0.75), 0, 1), pedal, redline, cut, t);

    // Near the end of the start take, hand over by itself.
    if (this._startNode && t - this._startNode.startedAt > this._startNode.duration - HANDOVER - 0.05) this.handover();

    const pull = cut ? 0 : clamp(load, 0, 1);
    // A cut and the return from it are sudden; ordinary throttle moves are smoothed a little.
    const tau = cut || this._wasCut ? 0.01 : 0.03;
    this._wasCut = cut;

    if (this._off.length) {
      // Part throttle already sounds mostly "on": the pulling layer comes in early.
      const a = (Math.pow(pull, 0.7) * Math.PI) / 2;
      this._mix(this._on, this._levels.on, rpm, idle, Math.sin(a), t, tau);
      this._mix(this._off, this._levels.off, rpm, idle, Math.cos(a), t, tau);
      this.loadFilter.frequency.setTargetAtTime(20000, t, 0.04);
    } else {
      const k = clamp((rpm - idle) / (redline - idle), 0, 1);
      this._mix(this._on, this._levels.on, rpm, idle, (1 + LOAD_BOOST * pull) * (cut ? 0.4 : 1), t, tau);
      // A closed throttle is softer, not muffled: the filter never shuts below 4.5 kHz (it was
      // 2.6 kHz, which took the clarity off the Nexia whenever the pedal was up).
      this.loadFilter.frequency.setTargetAtTime(4500 + 15000 * Math.pow(pull, 1.3) + 3000 * k, t, cut ? 0.01 : 0.04);
    }
  }

  // --- exhaust pops ---------------------------------------------------------------------

  /**
   * @param {number} pull 0..1 how hard the engine is pulling right now (0 during a cut)
   * @param {number} pedal 0..1 where the throttle really is, cut or not
   * @param {false|'limiter'|'shift'} cut the kind of fuel cut in progress
   */
  _pops(rpm, pull, pedal, redline, cut, t) {
    const P = this.sounds.set.pops;
    if (!P || !this.sounds.pops.length) return;
    const dt = clamp(t - (this._popClock || t), 0, 0.1);
    this._popClock = t;
    const revs = rpm / redline;
    // The charge builds while the engine pulls at high revs and fades when it does not.
    // (A floored pedal in neutral reads 0.75 here, and it floods the exhaust as well as any.)
    const from = P.from ?? 0.38;
    const feed = Math.min(1, pull * 1.33) * clamp((revs - from) / 0.3, 0, 1);
    if (pull > 0.25) this._charge += (feed - this._charge) * (1 - Math.exp(-dt / (P.quick ?? 0.4)));
    else this._charge *= Math.exp(-dt / 2.4);

    // The edge of a cut: a bang as the ignition comes back (every upshift under power, and
    // many of the limiter's cuts).
    const edge = cut && !this._popCut;
    this._popCut = cut;
    if (edge && this._charge > 0.3) {
      const chance = (cut === 'shift' ? P.shift : P.limiter) * Math.min(1, this._charge * 1.4);
      if (Math.random() < chance) this._firePop(cut === 'shift' ? 1.15 : 0.8, t, cut === 'shift' || Math.random() < 0.35);
      return;
    }
    // The throttle shut after a hard pull: it opens with a bang, then crackles.
    // (A lift that lands inside a limiter cut waits for the cut to end.)
    const lifted = !cut && this._pedalWas > 0.5 && pedal <= 0.12;
    if (pedal > 0.5 || (pedal <= 0.12 && !cut)) this._pedalWas = pedal;
    if (lifted && this._charge > 0.55 && revs > from + 0.12) {
      this._firePop(1.1, t + 0.03 + Math.random() * 0.05, true);
      this._charge = Math.max(0, this._charge - 1 / P.burst);
    }
    // Closed throttle with a hot exhaust: a burst that spends the charge.
    // It starts the moment the pedal comes up, and thins out as the charge is spent.
    const floor = from * 0.75;
    if (cut || pedal > 0.12 || revs < floor || this._charge < 0.04) return;
    const rate = Math.min(P.peak ?? 10, P.rate * this._charge * (0.35 + 0.65 * clamp((revs - floor) / 0.4, 0, 1)));
    if (Math.random() < rate * dt) {
      this._firePop(0.6 + 0.4 * this._charge, t + Math.random() * 0.012);
      this._charge = Math.max(0, this._charge - 1 / P.burst);
    }
  }

  /**
   * @param {number} strength about 0.6 (a crackle) to 1.15 (a bang)
   * @param {number} when context time
   * @param {boolean} bang two cracks at once, a little lower: the single hard report of a cut
   */
  _firePop(strength, when, bang = false) {
    const c = this.ctx;
    const P = this.sounds.set.pops;
    const bank = bang ? this.sounds.bangs : this.sounds.pops;
    // Never the same crack twice in a row.
    let i = Math.floor(Math.random() * bank.length);
    if (bank[i] === this._lastPop && bank.length > 1) i = (i + 1 + Math.floor(Math.random() * (bank.length - 1))) % bank.length;
    const p = bank[i];
    this._lastPop = p;
    const start = Math.max(when, c.currentTime);
    const play = (pop, rate, level, at, ceiling) => {
      const node = c.createBufferSource();
      node.buffer = pop.buffer;
      node.playbackRate.value = rate;
      const g = c.createGain();
      const real = Math.pow(10, (this._levels.squash * pop.levelDb + (pop.trimDb ?? 0)) / 20);
      // Played harder than recorded (P.gain). The loud ones are capped at `ceiling` (peak, before
      // the bus gain) and the strength is applied after the cap, so that capped cracks still
      // differ in size; where several land together the peak limiter holds the sum.
      g.gain.value = Math.min(this._levels.idle * real * (P.gain ?? 1), ceiling / pop.peak) * level;
      node.connect(g);
      // Two tailpipes: each crack comes from somewhere between them.
      if (c.createStereoPanner) {
        const pan = c.createStereoPanner();
        pan.pan.value = (Math.random() - 0.5) * 0.9;
        g.connect(pan).connect(this.popBus);
      } else {
        g.connect(this.popBus);
      }
      node.start(at);
    };
    const jitter = 0.8 + 0.2 * Math.random();
    // One crack at a time, never two laid a few milliseconds apart (that combed the sound into a
    // flanged smear). A bang is simply one of the biggest cracks played at full size. The pitch
    // moves only a little: a real exhaust gives each crack its own pitch, a wide spread does not
    // sound like one exhaust.
    const spread = this.sounds.pops.length < 6 ? 0.12 : 0.08;
    if (bang) play(p, 0.97 + Math.random() * 0.06, strength * jitter, start, BANG_PEAK);
    else play(p, 1 - spread / 2 + Math.random() * spread, strength * jitter, start, CRACK_PEAK);
    this.popCount++;
    if (bang) this.bangCount = (this.bangCount ?? 0) + 1;
  }

  // --- horn -----------------------------------------------------------------------------

  hornDown() {
    if (!this.ready || this._horn || !this.sounds.horn) return;
    const c = this.ctx;
    const h = this.sounds.set.horn;
    const node = c.createBufferSource();
    node.buffer = this.sounds.horn;
    node.loop = true;
    node.loopStart = h.loopStart;
    node.loopEnd = h.loopEnd;
    const g = c.createGain();
    g.gain.value = 1;
    node.connect(g).connect(this.fxBus);
    const t = c.currentTime;
    node.start(t, 0);
    this._horn = { node, gain: g, startedAt: t };
  }

  hornUp(immediate = false) {
    if (!this._horn) return;
    const c = this.ctx;
    const h = this.sounds.set.horn;
    const cur = this._horn;
    this._horn = null;
    // A tap still gives a complete short honk: never cut inside the attack.
    const earliest = cur.startedAt + (immediate ? 0 : Math.min(h.loopStart + 0.04, 0.14));
    const t = Math.max(c.currentTime, earliest);
    const x = 0.03;
    cur.gain.gain.setValueAtTime(1, t);
    cur.gain.gain.linearRampToValueAtTime(0, t + x);
    cur.node.stop(t + x + 0.02);
    if (immediate) return;
    // The natural ring-off of the same honk.
    const tail = c.createBufferSource();
    tail.buffer = this.sounds.horn;
    const g = c.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(1, t + x);
    tail.connect(g).connect(this.fxBus);
    tail.start(t, Math.max(0, h.releaseAt - x));
  }

  // --- gearbox --------------------------------------------------------------------------

  /**
   * The selector's own click. With the engine running the gear change is heard in the engine
   * (the cut, the drop or the blip of the revs), so the click stays in the background.
   */
  shift({ running }) {
    if (!this.ready || !this.sounds.shifts.length) return;
    const c = this.ctx;
    const t = c.currentTime;
    const buffer = this.sounds.shifts[this._shiftIndex++ % this.sounds.shifts.length];
    const node = c.createBufferSource();
    node.buffer = buffer;
    const g = c.createGain();
    g.gain.value = running ? 0.12 : 0.4;
    node.connect(g).connect(this.fxBus);
    node.start(t);
  }

  /** Pause or resume the whole graph with the page. */
  setSuspended(suspended) {
    if (!this.ctx) return;
    if (suspended && this.ctx.state === 'running') this.ctx.suspend();
    else if (!suspended && this.ctx.state === 'suspended') this.ctx.resume();
  }

  dispose() {
    this.hardStop();
    this.ctx?.close();
    this.ctx = null;
  }
}

/** A 33-point curve for setValueCurveAtTime from a function of 0..1. */
function curve(fn) {
  const n = 33;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = fn(i / (n - 1));
  return out;
}
