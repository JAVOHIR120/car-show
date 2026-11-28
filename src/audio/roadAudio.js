// The car on the street, besides its engine: the tyres on the asphalt, the wind, a tyre at the
// edge of its grip, a knock against a wall, and the cabin around the driver. These are shaped
// noise, not recordings: each is filtered and levelled by the speed and the forces of the drive.
// They join the engine's own master (one volume, one mute) on the same audio context.

const SECONDS = 4;

/** Pink noise (Paul Kellet's filter), a few seconds, to loop. */
function pinkNoise(ctx) {
  const n = ctx.sampleRate * SECONDS;
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
    b6 = w * 0.115926;
  }
  // a seamless loop: fade the end into the start
  const f = Math.floor(ctx.sampleRate * 0.05);
  for (let i = 0; i < f; i++) {
    const t = i / f;
    d[n - f + i] = d[n - f + i] * (1 - t) + d[i] * t;
  }
  return buf;
}

export class RoadAudio {
  /** @param {import('./engineAudio.js').EngineAudio} engine */
  constructor(engine) {
    this.engine = engine;
    this.ready = false;
    this._bumpWas = 0;
  }

  _build() {
    const c = this.engine.ctx;
    if (!c || this.ready) return !!c;
    const noise = pinkNoise(c);
    const loop = (filters, gainValue = 0) => {
      const src = c.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      src.loopStart = Math.random() * (SECONDS - 1);
      let node = src;
      for (const f of filters) node = node.connect(f);
      const g = c.createGain();
      g.gain.value = gainValue;
      node.connect(g).connect(this.engine.master);
      src.start(0, Math.random() * SECONDS);
      return { src, gain: g, filters };
    };
    const filter = (type, freq, q = 0.7) => {
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      return f;
    };
    // the tyres' rumble on coarse asphalt, and their hiss above it
    this.rumble = loop([filter('lowpass', 220, 0.9), filter('highpass', 35, 0.7)]);
    this.hiss = loop([filter('bandpass', 1400, 0.8)]);
    // the wind round the body
    this.wind = loop([filter('bandpass', 600, 0.55), filter('lowpass', 4000, 0.5)]);
    // a tyre at the limit: a narrow band that wavers
    this.squeal = loop([filter('bandpass', 1050, 9), filter('peaking', 2100, 4)]);
    this.squeal.filters[1].gain.value = 6;
    this.ready = true;
    return true;
  }

  /**
   * @param {number} dt
   * @param {{kmh:number, lateralG:number, brake:number, bump:number, cabin:boolean}} s
   */
  update(dt, s) {
    if (!this._build()) return;
    const c = this.engine.ctx;
    const now = c.currentTime;
    const tc = 0.08;
    const v = Math.max(0, s.kmh);
    const inside = s.cabin ? 1 : 0;
    // rolling: grows with the speed, louder inside (the body carries it), the hiss mostly outside
    const roll = Math.min(1, Math.pow(v / 110, 1.15));
    this.rumble.gain.gain.setTargetAtTime(roll * (inside ? 0.34 : 0.2), now, tc);
    this.rumble.filters[0].frequency.setTargetAtTime(150 + v * 2.2, now, tc);
    this.hiss.gain.gain.setTargetAtTime(Math.min(1, Math.pow(v / 150, 1.6)) * (inside ? 0.025 : 0.06), now, tc);
    // wind: with the square of the speed; inside, the glass takes the top off it
    const wind = Math.min(1, Math.pow(v / 170, 2));
    this.wind.gain.gain.setTargetAtTime(wind * (inside ? 0.16 : 0.22), now, tc);
    this.wind.filters[0].frequency.setTargetAtTime(380 + v * 6, now, tc);
    this.wind.filters[1].frequency.setTargetAtTime(inside ? 1400 : 4500, now, tc);
    // the tyres at the edge of their grip: hard cornering, or a hard stop at speed
    const corner = Math.max(0, Math.abs(s.lateralG) - 0.72) / 0.35;
    const stop = v > 25 && s.brake > 0.75 ? (s.brake - 0.75) * 2.4 : 0;
    const scream = Math.min(1, corner + stop) * Math.min(1, v / 30);
    this.squeal.gain.gain.setTargetAtTime(scream * 0.09, now, 0.05);
    this.squeal.filters[0].frequency.setTargetAtTime(950 + Math.sin(now * 23) * 60 + Math.sin(now * 7.3) * 90, now, 0.02);
    // a knock: when a contact starts
    if (s.bump > this._bumpWas + 0.12) this._knock(Math.min(1, s.bump));
    this._bumpWas = s.bump;
    this.engine.setCabin?.(inside);
  }

  /** A short, deep knock of the body against something solid. */
  _knock(strength) {
    const c = this.engine.ctx;
    const t = c.currentTime;
    const thump = c.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(95, t);
    thump.frequency.exponentialRampToValueAtTime(42, t + 0.25);
    const tg = c.createGain();
    tg.gain.setValueAtTime(0.0001, t);
    tg.gain.exponentialRampToValueAtTime(0.55 * strength + 0.05, t + 0.008);
    tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    thump.connect(tg).connect(this.engine.master);
    thump.start(t);
    thump.stop(t + 0.4);
    // and the crunch of the panel
    const src = c.createBufferSource();
    src.buffer = this.rumble.src.buffer;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const ng = c.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(0.9 * strength + 0.05, t + 0.005);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    src.connect(lp).connect(ng).connect(this.engine.master);
    src.start(t, Math.random() * 2);
    src.stop(t + 0.25);
  }

  /** Quiet everything (the ride is left; the engine goes on in the hall). */
  silence() {
    if (!this.ready) return;
    const now = this.engine.ctx.currentTime;
    for (const l of [this.rumble, this.hiss, this.wind, this.squeal]) l.gain.gain.setTargetAtTime(0, now, 0.05);
    this.engine.setCabin?.(0);
  }
}
