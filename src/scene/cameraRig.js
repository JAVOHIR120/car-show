import { MathUtils, Vector3 } from 'three';

const TAU = Math.PI * 2;
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const shortestAngle = (from, to) => MathUtils.euclideanModulo(to - from + Math.PI, TAU) - Math.PI;
const AXES = ['x', 'y', 'z'];
const _dir = new Vector3();

/**
 * Orbit camera for the show floor.
 * - Free look: pointer drag / pinch / wheel set goals; the camera follows with frame-rate
 *   independent damping (never a per-frame lerp).
 * - Shots: authored moves, a pure function of time through an ease; user input takes over cleanly.
 */
export class CameraRig {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new Vector3(0, 0.7, 0);
    this.theta = 0.6;
    this.phi = 1.35;
    this.radius = 8;
    this.goal = { theta: this.theta, phi: this.phi, radius: this.radius, target: this.target.clone() };
    this.limits = { minPhi: 0.62, maxPhi: 1.52, minRadius: 3.6, maxRadius: 13 };
    this.fitRadius = 8;
    this.keepOut = null; // Box3 (world) the camera never enters: the car, with a margin
    this.move = null;
    this.reducedMotion = false;
    this.onChange = null;
    // off while something else owns the camera (the intro): no input, no damping, no moves
    this.enabled = true;

    this._pointers = new Map();
    this._pinchStart = 0;
    this._radiusStart = 0;
    this._moving = true;

    this._down = (e) => this._onDown(e);
    this._moveEvt = (e) => this._onMove(e);
    this._up = (e) => this._onUp(e);
    this._wheel = (e) => this._onWheel(e);
    dom.addEventListener('pointerdown', this._down);
    dom.addEventListener('pointermove', this._moveEvt);
    dom.addEventListener('pointerup', this._up);
    dom.addEventListener('pointercancel', this._up);
    dom.addEventListener('wheel', this._wheel, { passive: false });
    this._apply();
  }

  /**
   * The reference distance every shot is a multiple of. A car is long and low, so three limits
   * apply and the farthest wins:
   *  - the full frame height against the car's bounding sphere (the look on a roomy screen),
   *  - the free width, so the car never runs under the text column or off a narrow screen,
   *  - the free height against the car's own height.
   * @param {number} sphereRadius bounding sphere of the car
   * @param {number} aspect viewport width / height
   * @param {{x:number, y:number}} free share of the viewport (0..1) left clear by the panels
   * @param {number} halfHeight half the car's height
   */
  setFit(sphereRadius, aspect, free = { x: 1, y: 1 }, halfHeight = 0) {
    const vHalf = MathUtils.degToRad(this.camera.fov) / 2;
    const tanV = Math.tan(vHalf);
    const previous = this.fitRadius;
    this.fitRadius = Math.max(
      (sphereRadius / Math.sin(vHalf)) * 1.02,
      (1.244 * sphereRadius) / (tanV * aspect * free.x),
      (1.49 * halfHeight) / (tanV * free.y),
    );
    // Keep the framing when the viewport changes: distances are multiples of the fit distance.
    const k = this.fitRadius / previous;
    this.radius *= k;
    this.goal.radius *= k;
    if (this.move) {
      this.move.from.radius *= k;
      this.move.to.radius *= k;
    }
    this._moving = true;
    this.limits.minRadius = this.fitRadius * 0.42;
    this.limits.maxRadius = this.fitRadius * 1.6;
  }

  /** Jump without animation (first frame, car swap, reduced motion). */
  snapTo(shot) {
    this.move = null;
    this.theta = this.goal.theta = shot.theta;
    this.phi = this.goal.phi = shot.phi;
    this.radius = this.goal.radius = shot.radius * this.fitRadius;
    this.target.copy(shot.target);
    this.goal.target.copy(shot.target);
    this._moving = true;
    this._apply();
  }

  /** Authored move to a shot: shot.radius is a multiple of the fit distance. */
  goTo(shot, duration = 1.5) {
    if (this.reducedMotion) {
      this.snapTo(shot);
      return;
    }
    this.move = {
      t: 0,
      duration,
      from: { theta: this.theta, phi: this.phi, radius: this.radius, target: this.target.clone() },
      to: {
        theta: this.theta + shortestAngle(this.theta, shot.theta),
        phi: shot.phi,
        radius: shot.radius * this.fitRadius,
        target: shot.target.clone(),
      },
    };
    this._moving = true;
  }

  get busy() {
    return this._moving;
  }

  update(dt) {
    if (!this.enabled) return;
    if (this.move) {
      const m = this.move;
      m.t = Math.min(m.t + dt / m.duration, 1);
      const k = easeInOutCubic(m.t);
      this.theta = m.from.theta + (m.to.theta - m.from.theta) * k;
      this.phi = m.from.phi + (m.to.phi - m.from.phi) * k;
      this.radius = m.from.radius + (m.to.radius - m.from.radius) * k;
      this.target.lerpVectors(m.from.target, m.to.target, k);
      if (m.t >= 1) {
        this.goal.theta = this.theta;
        this.goal.phi = this.phi;
        this.goal.radius = this.radius;
        this.goal.target.copy(this.target);
        this.move = null;
      }
      this._apply();
      return;
    }
    if (!this._moving) return;
    const lambda = 9;
    this.theta = MathUtils.damp(this.theta, this.goal.theta, lambda, dt);
    this.phi = MathUtils.damp(this.phi, this.goal.phi, lambda, dt);
    this.radius = MathUtils.damp(this.radius, this.goal.radius, lambda, dt);
    this.target.x = MathUtils.damp(this.target.x, this.goal.target.x, lambda, dt);
    this.target.y = MathUtils.damp(this.target.y, this.goal.target.y, lambda, dt);
    this.target.z = MathUtils.damp(this.target.z, this.goal.target.z, lambda, dt);
    const rest =
      Math.abs(this.theta - this.goal.theta) < 1e-4 &&
      Math.abs(this.phi - this.goal.phi) < 1e-4 &&
      Math.abs(this.radius - this.goal.radius) < 1e-3 &&
      this.target.distanceToSquared(this.goal.target) < 1e-6 &&
      this._pointers.size === 0;
    if (rest) {
      this.theta = this.goal.theta;
      this.phi = this.goal.phi;
      this.radius = this.goal.radius;
      this.target.copy(this.goal.target);
      this._moving = false;
    }
    this._apply();
  }

  _apply() {
    const sinPhi = Math.sin(this.phi);
    _dir.set(sinPhi * Math.sin(this.theta), Math.cos(this.phi), sinPhi * Math.cos(this.theta));
    this.camera.position.copy(this.target).addScaledVector(_dir, this._clear(_dir, this.radius));
    this.camera.lookAt(this.target);
    this.onChange?.();
  }

  /**
   * The distance to use along `dir` so the camera is not inside the keep-out box: `radius`
   * itself when that is already clear, otherwise the point where the ray leaves the box.
   * (Close shots aim at a wheel; orbiting from there would carry the lens through the body.)
   */
  _clear(dir, radius) {
    const box = this.keepOut;
    if (!box) return radius;
    let enter = -Infinity;
    let leave = Infinity;
    for (const a of AXES) {
      const o = this.target[a];
      const d = dir[a];
      if (Math.abs(d) < 1e-9) {
        if (o < box.min[a] || o > box.max[a]) return radius;
        continue;
      }
      const t0 = (box.min[a] - o) / d;
      const t1 = (box.max[a] - o) / d;
      enter = Math.max(enter, Math.min(t0, t1));
      leave = Math.min(leave, Math.max(t0, t1));
      if (enter > leave) return radius;
    }
    return radius > enter && radius < leave ? leave : radius;
  }

  _takeOver() {
    if (!this.move) return;
    this.move = null;
    this.goal.theta = this.theta;
    this.goal.phi = this.phi;
    this.goal.radius = this.radius;
    this.goal.target.copy(this.target);
  }

  _onDown(e) {
    if (!this.enabled) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    this.dom.setPointerCapture(e.pointerId);
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this._takeOver();
    if (this._pointers.size === 2) {
      this._pinchStart = this._pinchDistance();
      this._radiusStart = this.goal.radius;
    }
    this._moving = true;
  }

  _onMove(e) {
    const p = this._pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (this._pointers.size === 1) {
      const k = (Math.PI * 1.15) / Math.max(this.dom.clientHeight, 1);
      this.goal.theta -= dx * k;
      this.goal.phi = MathUtils.clamp(this.goal.phi - dy * k, this.limits.minPhi, this.limits.maxPhi);
    } else if (this._pointers.size === 2 && this._pinchStart > 0) {
      const ratio = this._pinchStart / Math.max(this._pinchDistance(), 1);
      // A close authored shot may sit inside the zoom limit: zooming must not throw it outward.
      const nearest = Math.min(this.limits.minRadius, this._radiusStart);
      this.goal.radius = MathUtils.clamp(this._radiusStart * ratio, nearest, this.limits.maxRadius);
    }
    this._moving = true;
  }

  _onUp(e) {
    this._pointers.delete(e.pointerId);
    if (this._pointers.size < 2) this._pinchStart = 0;
  }

  _onWheel(e) {
    e.preventDefault();
    if (!this.enabled) return;
    this._takeOver();
    const step = Math.exp(MathUtils.clamp(e.deltaY, -120, 120) * 0.0012);
    const nearest = Math.min(this.limits.minRadius, this.goal.radius);
    this.goal.radius = MathUtils.clamp(this.goal.radius * step, nearest, this.limits.maxRadius);
    this._moving = true;
  }

  _pinchDistance() {
    const [a, b] = [...this._pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  dispose() {
    const d = this.dom;
    d.removeEventListener('pointerdown', this._down);
    d.removeEventListener('pointermove', this._moveEvt);
    d.removeEventListener('pointerup', this._up);
    d.removeEventListener('pointercancel', this._up);
    d.removeEventListener('wheel', this._wheel);
  }
}
