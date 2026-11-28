// The car on the street, besides its engine: the tyres on the asphalt, the wind, the tyres
// sliding, a knock against a wall, and the cabin around the driver. The rolling, the wind and the
// knock are shaped noise, filtered and levelled by the speed and the forces of the drive. The
// sliding tyres are a real recording (tools/audio/skid.mjs): a scrub layer for tyres just past
// their grip and a squeal layer for a full slide, from a car skidding in circles on dry asphalt.
// They join the engine's own master (one volume, one mute) on the same audio context.
import { assetUrl, fetchAsset } from '../assetUrl.js';
import ROAD from './sets/road.json';

const SECONDS = 4;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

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
    this._loadSkids();
    this.ready = true;
    return true;
  }

  /** The two recorded tyre loops, started silent and kept running. */
  _loadSkids() {
    const c = this.engine.ctx;
    const get = (part) =>
      fetchAsset(assetUrl(`audio/road/${part.file}`))
        .then((r) => r.arrayBuffer())
        .then((b) => c.decodeAudioData(b));
    Promise.all([get(ROAD.scrub), get(ROAD.squeal)])
      .then(([scrub, squeal]) => {
        const start = (buffer, part) => {
          const src = c.createBufferSource();
          src.buffer = buffer;
          src.loop = true;
          src.loopStart = part.loopStart;
          src.loopEnd = part.loopEnd;
          const g = c.createGain();
          g.gain.value = 0;
          src.connect(g).connect(this.engine.master);
          src.start(0, part.loopStart + Math.random() * (part.loopEnd - part.loopStart));
          return { src, gain: g };
        };
        this.skid = { scrub: start(scrub, ROAD.scrub), squeal: start(squeal, ROAD.squeal) };
      })
      .catch((err) => console.warn('[road] the tyre sounds did not load:', err));
  }

  /**
   * @param {number} dt
   * @param {{kmh:number, lateralG:number, brake:number, bump:number, cabin:boolean,
   *         slide?:number, slideSpeed?:number}} s `slide` 0..1 how hard the tyres slide (drift,
   *         handbrake, wheelspin), `slideSpeed` m/s how fast they scrub over the road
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
    // The tyres past their grip: hard cornering, a hard stop at speed, a slide. Just past the
    // grip they scrub and chirp; in a full slide they scream. Faster over the road, louder and a
    // little higher.
    if (this.skid) {
      const corner = Math.max(0, Math.abs(s.lateralG) - 0.72) / 0.35;
      const stop = v > 25 && s.brake > 0.75 ? (s.brake - 0.75) * 2.4 : 0;
      const grip = Math.min(1, corner + stop) * Math.min(1, v / 30) * 0.6;
      const slide = Math.max(grip, s.slide ?? 0);
      const fast = Math.min(1, Math.max((s.slideSpeed ?? 0) / 9, grip));
      const scrub = smooth(0.06, 0.45, slide) * (0.35 + 0.65 * fast);
      const scream = smooth(0.3, 0.85, slide) * (0.25 + 0.75 * fast);
      this.skid.scrub.gain.gain.setTargetAtTime(scrub * 0.39, now, 0.06);
      this.skid.squeal.gain.gain.setTargetAtTime(scream * 0.35, now, 0.06);
      const rate = 0.93 + 0.12 * fast;
      this.skid.scrub.src.playbackRate.setTargetAtTime(rate, now, 0.15);
      this.skid.squeal.src.playbackRate.setTargetAtTime(rate, now, 0.15);
    }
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
    for (const l of [this.rumble, this.hiss, this.wind]) l.gain.gain.setTargetAtTime(0, now, 0.05);
    if (this.skid) for (const l of [this.skid.scrub, this.skid.squeal]) l.gain.gain.setTargetAtTime(0, now, 0.05);
    this.engine.setCabin?.(0);
  }
}
