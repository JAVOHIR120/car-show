// Graphics settings for the races: a preset (low, medium, high, ultra) or each setting by hand, and
// "auto", which chooses from what the graphics card is (and keeps it: see tick). Kept in the
// browser (localStorage).
//
//   scale     share of the screen's pixel density the picture is drawn at (0.5 .. 1)
//   shadows   0 (none), 2048 or 4096: the size of the shadow map round the car
//   post      'off' (straight to the screen, multisampled), 'bloom' (glow and grade), 'full'
//             (glow, grade and ambient occlusion)
//   blur      sub-frame copies per spinning wheel (1 = none)
import { createPost } from '../ride/post.js';

export const PRESETS = {
  low: { scale: 0.7, shadows: 0, post: 'off', blur: 1 },
  medium: { scale: 0.85, shadows: 2048, post: 'off', blur: 2 },
  high: { scale: 1, shadows: 2048, post: 'bloom', blur: 4 },
  ultra: { scale: 1, shadows: 4096, post: 'full', blur: 8 },
};
export const ORDER = ['low', 'medium', 'high', 'ultra'];
const KEY = 'graphics:v1';

/** What a card can carry, from its name: built-in graphics start at medium, discrete at ultra. */
export function detectPreset(stage) {
  if (stage.quality === 'low') return 'low';
  if (stage.gpuWeak) return 'medium';
  return 'ultra';
}

export class Graphics {
  /** @param {import('../scene/stage.js').Stage} stage */
  constructor(stage) {
    this.stage = stage;
    this.detected = detectPreset(stage);
    const saved = this._load();
    this.mode = saved?.mode ?? 'auto'; // 'auto' | 'preset' | 'custom'
    this.preset = saved?.preset ?? this.detected;
    this.values = { ...PRESETS[this.mode === 'auto' ? this.detected : this.preset], ...(this.mode === 'custom' ? saved?.values : {}) };
    this.showFps = saved?.showFps ?? false;
    this.world = null; // { post options, sun (the shadow light) }
    this._posts = new Map();
    this._frames = { sum: 0, n: 0, slowFor: 0, fastFor: 0, cool: 0 };
    this.fps = 0;
    this.onChange = null;
  }

  _load() {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  _save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ mode: this.mode, preset: this.preset, values: this.values, showFps: this.showFps }));
    } catch {
      /* private mode: the settings last this visit */
    }
  }

  /** "Auto", or a preset by name. */
  choose(name) {
    if (name === 'auto') {
      this.mode = 'auto';
      this.preset = this.detected;
    } else {
      this.mode = 'preset';
      this.preset = name;
    }
    this.values = { ...PRESETS[this.preset] };
    this._save();
    this.apply();
  }

  /** One setting by hand (the rest stay as they are). */
  set(key, value) {
    this.mode = 'custom';
    this.values = { ...this.values, [key]: value };
    this._save();
    this.apply();
  }

  setFps(on) {
    this.showFps = on;
    this._save();
    this.onChange?.();
  }

  /** The world now on screen: its finishing passes and its shadow light. */
  attach(world) {
    this.world = world;
    this.apply();
  }

  detach() {
    this.world = null;
  }

  /** Put the settings into effect on the stage and the world. */
  apply() {
    const s = this.stage;
    const v = this.values;
    const w = this.world;
    s.setPixelCap(Math.max(0.5, v.scale * Math.min(window.devicePixelRatio || 1, 2)));
    if (s.car && s.blurCopies !== v.blur) {
      s.blurCopies = v.blur;
      s.car.setBlurCopies(v.blur);
    }
    if (w) {
      // shadows: the key light's map, or none
      const sun = w.sun;
      if (sun) {
        const on = v.shadows > 0;
        if (sun.castShadow !== on) sun.castShadow = on;
        if (on && sun.shadow.mapSize.x !== v.shadows) {
          sun.shadow.mapSize.set(v.shadows, v.shadows);
          sun.shadow.map?.dispose();
          sun.shadow.map = null;
        }
      }
      // the finishing passes: none, glow and grade, or those with ambient occlusion
      if (v.post === 'off') s.post = null;
      else {
        let p = this._posts.get(v.post);
        if (!p) {
          p = createPost(s.renderer, s.scene, s.camera, { ...(w.post ?? {}), ao: v.post === 'full' });
          this._posts.set(v.post, p);
        }
        s.post = p;
      }
    }
    s.invalidate();
    this.onChange?.();
  }

  /** The preset auto mode has settled on (or the one chosen). */
  get current() {
    return this.mode === 'custom' ? 'custom' : this.preset;
  }

  /**
   * Every frame: the frame rate for the counter. Auto mode no longer steps the preset during play.
   * The owner (2026-12-01): «o'yin grafikasiga tasir qilmasdan ... fpsni oshir». A step changed
   * the picture in the middle of a race (ambient occlusion off, smaller shadows), and every step
   * compiled the shaders again, a freeze of half a second. Another program holding the graphics
   * card (a voice-cloning job did) made it step down while the game itself was not the load.
   * Auto now chooses once, from the card, and the player picks another preset by hand.
   */
  tick(dt) {
    const f = this._frames;
    if (document.hidden || dt <= 0 || dt > 0.25) return;
    f.sum += dt;
    f.n++;
    if (f.sum < 0.5) return;
    const mean = f.sum / f.n;
    this.fps = 1 / mean;
    f.sum = f.n = 0;
    this.onChange?.();
  }

  dispose() {
    for (const p of this._posts.values()) p.dispose();
    this._posts.clear();
  }
}
