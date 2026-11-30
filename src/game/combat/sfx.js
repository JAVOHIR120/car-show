// The fights' sounds: real recordings (weapons.json, cut by tools/audio/weapons.mjs from Sonniss
// #GameAudioGDC takes) placed in space round the listener: each one-shot goes through its own
// panner, louder near and quieter far, a little higher or lower each time so a repeat never sounds
// the same. They join the engine's master bus (the volume, the mute, the cabin's muffling).
import { assetUrl, fetchAsset } from '../../assetUrl.js';
import SET from '../../audio/sets/weapons.json';

export class CombatSounds {
  /** @param {import('../../audio/engineAudio.js').EngineAudio} engine */
  constructor(engine) {
    this.engine = engine;
    this.buffers = new Map();
    this.loading = null;
    this.loops = new Set();
  }

  get ctx() {
    return this.engine?.ctx ?? null;
  }

  /** Fetch and decode every sound once there is an audio context (the first key or click). */
  load() {
    const c = this.ctx;
    if (!c || this.loading) return this.loading;
    this.loading = Promise.all(
      Object.entries(SET).map(async ([id, s]) => {
        try {
          const b = await (await fetchAsset(assetUrl(`audio/weapons/${s.file}`))).arrayBuffer();
          this.buffers.set(id, await c.decodeAudioData(b));
        } catch (err) {
          console.warn('[combat] sound did not load:', id, err);
        }
      }),
    );
    return this.loading;
  }

  /** The ears: where the camera is and where it looks. */
  listen(camera) {
    const c = this.ctx;
    if (!c) return;
    const l = c.listener;
    const p = camera.position;
    const e = camera.matrixWorld.elements;
    const t = c.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(p.x, t, 0.02);
      l.positionY.setTargetAtTime(p.y, t, 0.02);
      l.positionZ.setTargetAtTime(p.z, t, 0.02);
      l.forwardX.setTargetAtTime(-e[8], t, 0.02);
      l.forwardY.setTargetAtTime(-e[9], t, 0.02);
      l.forwardZ.setTargetAtTime(-e[10], t, 0.02);
      l.upX.setTargetAtTime(e[4], t, 0.02);
      l.upY.setTargetAtTime(e[5], t, 0.02);
      l.upZ.setTargetAtTime(e[6], t, 0.02);
    } else {
      l.setPosition(p.x, p.y, p.z);
      l.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]);
    }
  }

  _panner(x, y, z, near, far) {
    const c = this.ctx;
    const p = c.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'inverse';
    p.refDistance = near;
    p.maxDistance = far;
    p.rolloffFactor = 1.1;
    if (p.positionX) {
      p.positionX.value = x;
      p.positionY.value = y;
      p.positionZ.value = z;
    } else p.setPosition(x, y, z);
    return p;
  }

  /**
   * One sound at a place. `id` may be a list: one of them is picked.
   * @returns {{set:(x:number,y:number,z:number)=>void}|null}
   */
  play(id, x, y, z, { gain = 1, rate = 1, near = 6, far = 900, spread = 0.06, at = 0 } = {}) {
    const c = this.ctx;
    if (!c) return null;
    const pick = Array.isArray(id) ? id[Math.floor(Math.random() * id.length)] : id;
    const buffer = this.buffers.get(pick);
    if (!buffer) return null;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * spread);
    const g = c.createGain();
    g.gain.value = gain;
    const pan = this._panner(x, y, z, near, far);
    src.connect(g).connect(pan).connect(this.engine.master);
    src.start(c.currentTime + at);
    src.onended = () => {
      src.disconnect();
      pan.disconnect();
    };
    return {
      set(px, py, pz) {
        if (pan.positionX) {
          pan.positionX.value = px;
          pan.positionY.value = py;
          pan.positionZ.value = pz;
        } else pan.setPosition(px, py, pz);
      },
    };
  }

  /** A sound for the listener alone (one's own pickup, the warning): no place, no distance. */
  near(id, { gain = 1, rate = 1, spread = 0.04 } = {}) {
    const c = this.ctx;
    const pick = Array.isArray(id) ? id[Math.floor(Math.random() * id.length)] : id;
    const buffer = this.buffers.get(pick);
    if (!c || !buffer) return;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * spread);
    const g = c.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.engine.master);
    src.start();
    src.onended = () => src.disconnect();
  }

  /** A loop that follows something (a shield's hum, a fire): set its place and level; stop it. */
  loop(id, x, y, z, { gain = 1, near = 5, far = 300, rate = 1 } = {}) {
    const c = this.ctx;
    const buffer = this.buffers.get(id);
    if (!c || !buffer) return null;
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(gain, c.currentTime, 0.08);
    const pan = this._panner(x, y, z, near, far);
    src.connect(g).connect(pan).connect(this.engine.master);
    src.start(0, Math.random() * buffer.duration);
    const handle = {
      set(px, py, pz) {
        if (pan.positionX) {
          pan.positionX.value = px;
          pan.positionY.value = py;
          pan.positionZ.value = pz;
        } else pan.setPosition(px, py, pz);
      },
      level(v) {
        g.gain.setTargetAtTime(v, c.currentTime, 0.1);
      },
      stop: () => {
        g.gain.setTargetAtTime(0, c.currentTime, 0.12);
        src.stop(c.currentTime + 0.6);
        src.onended = () => {
          src.disconnect();
          pan.disconnect();
        };
        this.loops.delete(handle);
      },
    };
    this.loops.add(handle);
    return handle;
  }

  stopAll() {
    for (const l of [...this.loops]) l.stop();
  }
}
