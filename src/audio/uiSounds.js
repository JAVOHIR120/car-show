// Short one-shots for the menus and the intro, from the game's own real recordings (Sonniss
// #GameAudioGDC takes cut by tools/audio/weapons.mjs): played on the engine's master bus, so the
// volume and the mute apply. Nothing plays until the audio is up (the first key or click; the
// Windows program may start it at once).
import { assetUrl, fetchAsset } from '../assetUrl.js';
import SET from './sets/weapons.json';

export class UiSounds {
  /** @param {import('./engineAudio.js').EngineAudio} engine */
  constructor(engine) {
    this.engine = engine;
    this.buffers = new Map();
    this.loading = new Map();
  }

  _load(id) {
    const c = this.engine.ctx;
    if (!c || !SET[id]) return null;
    if (!this.loading.has(id)) {
      this.loading.set(
        id,
        (async () => {
          try {
            const b = await (await fetchAsset(assetUrl(`audio/weapons/${SET[id].file}`))).arrayBuffer();
            this.buffers.set(id, await c.decodeAudioData(b));
          } catch (err) {
            console.warn('[ui] sound did not load:', id, err);
          }
        })(),
      );
    }
    return this.loading.get(id);
  }

  /** Fetch and decode ahead of time (once there is an audio context). */
  preload(ids) {
    for (const id of ids) this._load(id);
  }

  async play(id, { gain = 1, rate = 1 } = {}) {
    const c = this.engine.ctx;
    if (!c) return;
    if (!this.buffers.has(id)) await this._load(id);
    const buffer = this.buffers.get(id);
    if (!buffer || !this.engine.master) return;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.engine.uiBus ?? this.engine.master);
    src.start();
    src.onended = () => src.disconnect();
  }
}
