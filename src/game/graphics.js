// Graphics settings for the races: a preset (low, medium, high, ultra) or each setting by hand, and
// "auto", which starts from what the graphics card is and then follows the frame time, stepping
// down when frames come slow and back up when there is room. Kept in the browser (localStorage).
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
   * Every frame: the frame rate for the counter and, in auto mode, the steps: two seconds of frames
   * slower than 21 ms take it a preset down; six seconds faster than 11 ms, a preset up (never
   * above what the card was found to be).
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
    if (this.mode !== 'auto') return;
    f.cool = Math.max(0, f.cool - 0.5);
    f.slowFor = mean > 0.021 ? f.slowFor + 0.5 : 0;
    f.fastFor = mean < 0.011 ? f.fastFor + 0.5 : 0;
    const at = ORDER.indexOf(this.preset);
    if (f.cool === 0 && f.slowFor >= 2 && at > 0) {
      this.preset = ORDER[at - 1];
      this.values = { ...PRESETS[this.preset] };
      f.slowFor = 0;
      f.cool = 4;
      this.apply();
    } else if (f.cool === 0 && f.fastFor >= 6 && at < ORDER.indexOf(this.detected)) {
      this.preset = ORDER[at + 1];
      this.values = { ...PRESETS[this.preset] };
      f.fastFor = 0;
      f.cool = 6;
      this.apply();
    }
  }

  dispose() {
    for (const p of this._posts.values()) p.dispose();
    this._posts.clear();
  }
}
