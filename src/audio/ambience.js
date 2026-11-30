// A track's own sound around the car: recorded beds that loop under everything (a port at night,
// its terminal in the distance) and others that grow as the car nears where they belong (water
// lapping at the quay, a ship being loaded). They go into the engine's master bus, so they follow
// the volume and are muffled with the rest in the driver's seat.
import { assetUrl, fetchAsset } from '../assetUrl.js';

/** 1 near, nothing far, eased between. */
export const falloff = (d, near, far) => (d <= near ? 1 : d >= far ? 0 : (1 - (d - near) / (far - near)) ** 2);

export class Ambience {
  /**
   * @param {import('./engineAudio.js').EngineAudio} engine
   * @param {{dir: string, layers: {id: string, file: string, loopStart: number, loopEnd: number,
   *   gain: number | ((x: number, z: number) => number)}[]}} def
   */
  constructor(engine, def) {
    this.engine = engine;
    this.def = def;
    this.layers = [];
    this.on = false;
    this._loading = null;
  }

  /** Load (once) and start every layer silent; update() brings them up. */
  start() {
    const c = this.engine?.ctx;
    if (!c || this.on) return;
    this.on = true;
    this._loading ??= Promise.all(
      this.def.layers.map((l) =>
        fetchAsset(assetUrl(`${this.def.dir}/${l.file}`))
          .then((r) => r.arrayBuffer())
          .then((b) => c.decodeAudioData(b))
          .then((buffer) => ({ ...l, buffer })),
      ),
    )
      .then((loaded) => (this._buffers = loaded))
      .catch((err) => console.warn('[ambience] did not load:', err));
    this._loading.then(() => {
      if (!this.on || !this._buffers) return;
      for (const l of this._buffers) {
        const src = c.createBufferSource();
        src.buffer = l.buffer;
        src.loop = true;
        src.loopStart = l.loopStart;
        src.loopEnd = l.loopEnd;
        const g = c.createGain();
        g.gain.value = 0;
        src.connect(g).connect(this.engine.master);
        // each from a different place in its loop, so two visits never sound the same
        src.start(0, l.loopStart + Math.random() * (l.loopEnd - l.loopStart));
        this.layers.push({ def: l, src, gain: g });
      }
    });
  }

  /** Each layer to its level for where the car is (eased over half a second). */
  update(x, z) {
    if (!this.layers.length) return;
    const now = this.engine.ctx.currentTime;
    for (const l of this.layers) {
      const g = typeof l.def.gain === 'function' ? l.def.gain(x, z) : l.def.gain;
      l.gain.gain.setTargetAtTime(g, now, 0.5);
    }
  }

  /** Fade out and let go of the sources (the decoded buffers stay for the next start). */
  stop() {
    this.on = false;
    const c = this.engine?.ctx;
    for (const l of this.layers) {
      l.gain.gain.setTargetAtTime(0, c.currentTime, 0.15);
      l.src.stop(c.currentTime + 1);
      l.src.onended = () => l.gain.disconnect();
    }
    this.layers = [];
  }
}
