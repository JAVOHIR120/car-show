// The way into the game. The hall is dark; a light bar comes on over the car's tail with a heavy
// clunk; the camera runs low along the car's left side from the tail to the nose while the bar
// slides over the bodywork, so its reflection travels down the paint; the engine catches (the
// car's own recorded start) and its lamps come on; the hall lights up as the camera rises into
// the show floor's hero view, and the name lands.
//
// Every picture is a pure function of the intro's time t in seconds (pose), so any moment can be
// drawn on its own (styleframes, a skip to the end); the sounds and the engine are cued as t
// passes them. The last pose is exactly the hero shot, so the camera rig takes over without a jump.
import { BoxGeometry, MathUtils, Mesh, MeshBasicMaterial, RectAreaLight, Vector3 } from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { SHOTS } from '../cars.js';

export const INTRO = {
  barOn: 0.6, // the light bar strikes
  engine: 2.3, // the starter turns (the lamps follow when the engine catches)
  barEnd: 3.4, // the bar has passed the nose
  hallFrom: 3.3, // the hall's own light comes up…
  hallTo: 5.3, // …to its full level
  camEnd: 5.6, // the camera arrives at the hero view
  logo: 5.0, // the name lands
  prompt: 6.3, // "press enter"
  length: 6.6,
};

/**
 * The hall as the menus keep it once the intro is over: dimmer than the show floor's daylight
 * (a night garage, the paint and the lamps doing the work) with the light bar parked over the car.
 */
export const MENU_LOOK = { env: 0.5, bg: 0.06, key: 0.9, bar: 9, barY: 3.1 };

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (a, b, t) => {
  const x = clamp01((t - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const easeInOutSine = (x) => -(Math.cos(Math.PI * clamp01(x)) - 1) / 2;

/**
 * A monotone cubic through (s_i, v_i) (Fritsch-Carlson): it passes every key and never
 * overshoots between them, so the camera does not swing past a mark and back.
 */
function monotone(xs, ys) {
  const n = xs.length;
  const d = [];
  const m = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const h = a * a + b * b;
    if (h > 9) {
      const k = 3 / Math.sqrt(h);
      m[i] = k * a * d[i];
      m[i + 1] = k * b * d[i];
    }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i];
    const t = (x - xs[i]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

let rectLib = false;

export class Intro {
  /**
   * @param {import('./stage.js').Stage} stage
   * @param {{ onEngine?: () => void, onLogo?: () => void, onPrompt?: () => void, sound?: (id: string, gain?: number) => void }} cues
   */
  constructor(stage, cues = {}) {
    this.stage = stage;
    this.cues = cues;
    this.t = 0;
    this.done = false;
    this._fired = new Set();
    if (!rectLib) {
      RectAreaLightUniformsLib.init();
      rectLib = true;
    }
    const car = stage.car;
    const s = car.size; // x width, y height, z length, metres
    this.size = s.clone();
    // the light bar: a long soft panel across the car, 2.7 m up, facing down
    const span = s.x + 2.2;
    this.bar = new RectAreaLight('#f2f5ff', 0, span, 0.34);
    this.bar.rotation.x = -Math.PI / 2;
    // the fixture itself, so the bar and its reflection on the floor read as a real lamp
    this.fixture = new Mesh(new BoxGeometry(span, 0.05, 0.34), new MeshBasicMaterial({ color: '#ffffff' }));
    this.fixture.material.color.setScalar(0);
    // the camera's keys (left side of the car: theta from the nose toward +X), in fractions of the
    // fit distance and the car's size, the last one being the hero shot itself
    const hero = SHOTS.hero;
    const keys = [
      { s: 0, theta: 2.62, phi: 1.505, radius: 0.6, tx: 0, ty: 0.36, tz: -0.26 },
      { s: 0.38, theta: 1.66, phi: 1.52, radius: 0.56, tx: 0, ty: 0.38, tz: -0.02 },
      { s: 0.68, theta: 0.62, phi: 1.5, radius: 0.6, tx: 0, ty: 0.42, tz: 0.2 },
      { s: 1, theta: hero.theta, phi: hero.phi, radius: hero.radius, tx: hero.target[0], ty: hero.target[1], tz: hero.target[2] },
    ];
    const xs = keys.map((k) => k.s);
    this.curve = {};
    for (const f of ['theta', 'phi', 'radius', 'tx', 'ty', 'tz']) this.curve[f] = monotone(xs, keys.map((k) => k[f]));
    this._target = new Vector3();
    this._dir = new Vector3();
  }

  begin() {
    const st = this.stage;
    const { scene, env, renderer } = st;
    this.saved = {
      environmentIntensity: scene.environmentIntensity,
      backgroundIntensity: scene.backgroundIntensity,
      key: env.key.intensity,
      exposure: renderer.toneMappingExposure,
      shadowAuto: renderer.shadowMap.autoUpdate,
    };
    scene.add(this.bar, this.fixture);
    // the camera is the intro's until the end; the car is still, and the bar's light casts no
    // shadow, so the shadow map stays as drawn
    st.rig.enabled = false;
    st.rig.move = null;
    this.t = 0;
    this.done = false;
    this._fired.clear();
    this.pose(0);
  }

  /** The whole picture at intro time t (seconds). */
  pose(t) {
    const st = this.stage;
    const { scene, env, camera } = st;
    const s = this.size;
    // the hall: black until the bar, nearly black under it, then its own light comes up under the
    // camera's rise, to the menus' night-garage level
    const M = MENU_LOOK;
    const hall = smooth(INTRO.hallFrom, INTRO.hallTo, t);
    scene.environmentIntensity = MathUtils.lerp(t < INTRO.barOn ? 0.006 : 0.03, M.env, hall);
    scene.backgroundIntensity = MathUtils.lerp(0, M.bg, hall);
    env.key.intensity = M.key * smooth(INTRO.hallFrom + 0.3, INTRO.hallTo, t);
    // the bar: strikes at barOn (a fluorescent's two flickers), slides tail → nose, then settles
    // back over the middle of the car at the menus' level
    let on = 0;
    if (t >= INTRO.barOn) {
      const k = t - INTRO.barOn;
      on = k < 0.06 ? 1 : k < 0.11 ? 0.15 : k < 0.17 ? 1 : k < 0.21 ? 0.45 : 1;
    }
    const slide = easeInOutSine((t - INTRO.barOn) / (INTRO.barEnd - INTRO.barOn));
    const settle = smooth(INTRO.barEnd, INTRO.hallTo, t);
    const z = MathUtils.lerp(MathUtils.lerp(-0.72 * s.z, 0.78 * s.z, slide), 0, settle);
    const y = MathUtils.lerp(2.7, M.barY, settle);
    const level = MathUtils.lerp(26, M.bar, settle) * on;
    this.bar.position.set(0, y, z);
    this.bar.intensity = level;
    this.fixture.position.set(0, y + 0.03, z);
    this.fixture.material.color.setScalar(3.2 * (level / 26));
    this.fixture.visible = level > 0.001;
    // the camera: one continuous move on an eased clock, through the keys to the hero shot
    const u = easeInOutSine((t - INTRO.barOn + 0.15) / (INTRO.camEnd - INTRO.barOn + 0.15));
    const c = this.curve;
    const fit = st.rig.fitRadius;
    this._target.set(c.tx(u) * s.x, c.ty(u) * s.y, c.tz(u) * s.z);
    const theta = c.theta(u);
    const phi = c.phi(u);
    const r = c.radius(u) * fit;
    const sp = Math.sin(phi);
    this._dir.set(sp * Math.sin(theta), Math.cos(phi), sp * Math.cos(theta));
    camera.position.copy(this._target).addScaledVector(this._dir, r);
    camera.lookAt(this._target);
    camera.updateMatrixWorld();
    st.invalidate();
  }

  /** Each frame while it runs. */
  update(dt) {
    if (this.done) return;
    const prev = this.t;
    this.t = Math.min(INTRO.length, this.t + dt);
    this._cue(prev, this.t);
    this.pose(this.t);
    if (this.t >= INTRO.length) this.end();
  }

  _cue(a, b) {
    const at = (time, id, fn) => {
      if (a <= time && b > time && !this._fired.has(id)) {
        this._fired.add(id);
        fn();
      }
    };
    at(INTRO.barOn, 'bar', () => this.cues.sound?.('metal_hit', 0.55));
    at(INTRO.engine, 'engine', () => this.cues.onEngine?.());
    at(INTRO.barEnd - 0.1, 'whoosh', () => this.cues.sound?.('missile_fly', 0.22));
    at(INTRO.logo, 'logo', () => {
      this.cues.sound?.('metal_big', 0.7);
      this.cues.onLogo?.();
    });
    at(INTRO.prompt, 'prompt', () => this.cues.onPrompt?.());
  }

  /** Straight to the end (a key pressed): every cue not yet given, then the last pose. */
  skip() {
    if (this.done) return;
    const prev = this.t;
    this.t = INTRO.length;
    for (const id of ['engine', 'logo', 'prompt']) {
      if (this._fired.has(id)) continue;
      this._fired.add(id);
      if (id === 'engine') this.cues.onEngine?.();
      if (id === 'logo') this.cues.onLogo?.();
      if (id === 'prompt') this.cues.onPrompt?.();
    }
    void prev;
    this.pose(this.t);
    this.end();
  }

  /**
   * The hall left at the menus' look, the bar's light staying over the car as part of the garage
   * (the race hides it with the rest of the show floor: env.extras), the rig on the hero shot,
   * where the camera now is. The fixture itself goes: it is out of frame on the hero shot, but the
   * garage and the attract shots would show it as a white plank hanging in the dark.
   */
  end() {
    if (this.done) return;
    this.done = true;
    const st = this.stage;
    this.pose(INTRO.length);
    this.fixture.visible = false;
    st.env.extras = [...(st.env.extras ?? []), this.bar];
    st.rig.enabled = true;
    st.rig.snapTo(st.resolveShot(SHOTS.hero));
    st.invalidate();
  }

  /** (kept for the front end: the lights are already left in place by end) */
  keepLights() {}
}
