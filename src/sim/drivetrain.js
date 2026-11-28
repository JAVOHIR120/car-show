const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const approach = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-rate * dt));

/** Piecewise-linear lookup in [[t, value], ...]. */
function sample(profile, t) {
  if (t <= profile[0][0]) return profile[0][1];
  for (let i = 1; i < profile.length; i++) {
    if (t <= profile[i][0]) {
      const [t0, v0] = profile[i - 1];
      const [t1, v1] = profile[i];
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return profile[profile.length - 1][1];
}

/**
 * Engine + gearbox on a rolling road: the car stays on the platform, the driven wheels turn.
 * The model is deliberately small: free revving in neutral, a slipping clutch from rest,
 * locked gears with a torque curve, engine braking, a rev limiter and timed shifts.
 */
export class Drivetrain {
  constructor(spec) {
    this.spec = spec;
    this.state = 'off'; // off | starting | running | stopping
    this.rpm = 0;
    this.gear = 0; // 0 = neutral
    this.throttle = 0; // driver input 0..1
    this.brake = 0;
    this.clutch = false; // the pedal held down: the engine runs free of the wheels
    this.speed = 0; // m/s at the tyre
    this.spin = 0; // m/s the driven tyres turn faster than the road (wheelspin, street drift)
    this.load = 0; // smoothed engine load for the sound, 0..1
    this.accel = 0; // m/s^2, for body squat
    this.rpmRate = 0; // rpm/s, for the torque reaction
    this.limiting = false;

    this._t = 0;
    this._shift = null; // { t, duration, to }
    this._limiterCut = 0;
    this.onEvent = null; // (type, detail) => void
  }

  get wheelOmega() {
    return this.speed / this.spec.wheelRadius;
  }

  /** The driven wheels: faster than the road while they spin. */
  get driveOmega() {
    return (this.speed + this.spin) / this.spec.wheelRadius;
  }

  get speedKmh() {
    return this.speed * 3.6;
  }

  get shifting() {
    return this._shift !== null;
  }

  /** The shift in progress: +1 up, -1 down, 0 none (engaging or leaving neutral counts as none). */
  get shiftDir() {
    const sh = this._shift;
    if (!sh || sh.from < 1 || sh.to < 1) return 0;
    return Math.sign(sh.to - sh.from);
  }

  /** Where a free engine settles for a pedal position. Flat out it aims past the limiter. */
  freeRevTarget(throttle) {
    const s = this.spec;
    return s.idleRpm + Math.pow(clamp(throttle, 0, 1), 1.15) * (s.redline * 1.22 - s.idleRpm);
  }

  /**
   * Move a free engine toward a target speed. An engine gains and loses revs at a nearly steady
   * rate set by its torque and its flywheel (measured on the recordings: the M4 falls about
   * 2200 rpm per second), and only eases in over the last few hundred rpm.
   */
  _revTo(target, dt, scale = 1) {
    const s = this.spec;
    const up = target > this.rpm;
    const want = approach(this.rpm, target, (up ? s.revUp : s.revDown) * scale, dt);
    const cap = (up ? (s.revUpMax ?? 8000) : (s.revDownMax ?? 2600)) * dt;
    return this.rpm + clamp(want - this.rpm, -cap, cap);
  }

  /** rpm the engine would turn at if locked to the wheels in a gear. */
  lockedRpm(gear) {
    if (gear < 1) return 0;
    const s = this.spec;
    return ((this.speed + this.spin) / (2 * Math.PI * s.wheelRadius)) * 60 * s.gears[gear - 1] * s.finalDrive;
  }

  start() {
    if (this.state !== 'off') return false;
    this.state = 'starting';
    this._t = 0;
    this.onEvent?.('start');
    return true;
  }

  stop() {
    if (this.state !== 'running' && this.state !== 'starting') return false;
    this.state = 'stopping';
    this._t = 0;
    this._stopFrom = this.rpm;
    this._shift = null;
    this.onEvent?.('stop');
    return true;
  }

  shiftUp() {
    return this._requestShift(this.gear + 1);
  }

  shiftDown() {
    return this._requestShift(this.gear - 1);
  }

  _requestShift(to) {
    const s = this.spec;
    if (this._shift || to < 0 || to > s.gears.length || to === this.gear) return false;
    // A downshift that would over-rev the engine is refused, as a real gearbox ECU does.
    if (to >= 1 && this.lockedRpm(to) > s.redline + 300) {
      this.onEvent?.('shift-denied', { to });
      return false;
    }
    const from = this.gear;
    const running = this.state === 'running';
    this._shift = { t: 0, duration: running ? s.shiftTime : 0.12, to, from };
    this.onEvent?.('shift', { from, to, up: to > from, running });
    return true;
  }

  update(dt) {
    const s = this.spec;
    const prevRpm = this.rpm;
    const prevSpeed = this.speed;
    this._t += dt;

    if (this.state === 'starting') {
      this.rpm = sample(s.startProfile, this._t);
      if (this._t >= s.startProfile[s.startProfile.length - 1][0]) {
        // No snap to the idle: the free-rev law below brings a start flare down by itself.
        this.state = 'running';
        this.onEvent?.('running');
      }
    } else if (this.state === 'stopping') {
      const k = clamp(this._t / s.stopTime, 0, 1);
      this.rpm = this._stopFrom * (1 - k) * (1 - k);
      if (k >= 1) {
        this.state = 'off';
        this.rpm = 0;
        this.onEvent?.('off');
      }
    }

    const running = this.state === 'running';
    let throttle = running ? clamp(this.throttle, 0, 1) : 0;

    // Rev limiter: a short fuel cut each time the redline is reached.
    this._limiterCut = Math.max(0, this._limiterCut - dt);
    if (running && this.rpm >= s.redline && this._limiterCut === 0) {
      this._limiterCut = 0.04;
      this.onEvent?.('limiter');
    }
    this.limiting = this._limiterCut > 0;

    // Shift in progress: clutch open, power cut, revs move to the next gear's speed.
    let clutchOpen = this.gear === 0 || this.clutch;
    if (this._shift) {
      const sh = this._shift;
      sh.t += dt;
      clutchOpen = true;
      if (sh.t >= sh.duration) {
        this.gear = sh.to;
        this._shift = null;
        clutchOpen = this.gear === 0 || this.clutch;
        this.onEvent?.('gear', { gear: this.gear });
      }
    }

    let drive = 0; // m/s^2 from the engine
    if (running || this.state === 'starting' || this.state === 'stopping') {
      if (this.state !== 'running') {
        // start / stop profiles own the rpm
      } else if (this._shift) {
        const sh = this._shift;
        const target = sh.to >= 1 ? Math.max(this.lockedRpm(sh.to), s.idleRpm) : s.idleRpm + throttle * 600;
        const rate = sh.to > sh.from ? 14 : 18; // revs fall on an upshift, blip up on a downshift
        this.rpm = approach(this.rpm, target, rate, dt);
      } else if (clutchOpen) {
        if (this.limiting) {
          // Fuel cut: for a few hundredths of a second the engine only loses revs, then it is
          // back on the power. Ten to fifteen of these per second is the limiter's stutter.
          this.rpm -= (s.revDownMax ?? 2600) * 1.3 * dt;
        } else {
          this.rpm = this._revTo(this.freeRevTarget(throttle), dt);
        }
      } else {
        const locked = this.lockedRpm(this.gear);
        const ratio = (s.gears[this.gear - 1] * s.finalDrive) / (s.gears[0] * s.finalDrive);
        if (locked < s.idleRpm * 1.15) {
          // Pulling away: the clutch slips and holds the engine at a launch speed.
          const launch = s.idleRpm + throttle * (s.launchRpm - s.idleRpm);
          this.rpm = this._revTo(Math.max(launch, locked), dt, 0.8);
          drive = throttle * s.accel * ratio * 0.9;
        } else {
          this.rpm = locked;
          const x = clamp((locked - s.idleRpm) / (s.redline - s.idleRpm), 0, 1);
          // Flat torque with a soft rise and a fade near the limiter.
          const torque = 0.72 + 0.28 * Math.sin(Math.PI * clamp(x * 1.05, 0, 1));
          drive = this.limiting ? 0 : throttle * s.accel * ratio * torque;
          if (throttle < 0.02) drive -= s.engineBrake * ratio * (0.35 + x); // engine braking
        }
      }
      this.rpm = clamp(this.rpm, 0, s.redline + 120);
    }

    // The tyre on the rollers.
    const drag = s.drag * this.speed * this.speed + (this.speed > 0.05 ? 0.12 : 0);
    const braking = this.brake * 9.5;
    this.speed = Math.max(0, this.speed + (drive - drag - braking) * dt);
    if (!clutchOpen && this.state === 'running' && this.speed < 0.02 && throttle < 0.02) this.speed = 0;

    // Without the engine the clutch is effectively open: the wheels just coast down.
    this.accel = (this.speed - prevSpeed) / Math.max(dt, 1e-4);
    this.push = Math.max(0, drive); // the engine's push at the wheels, m/s^2 (tyre grip on the street)
    this.rpmRate = (this.rpm - prevRpm) / Math.max(dt, 1e-4);
    const loadGoal = running ? (clutchOpen ? throttle * 0.75 : throttle) : 0;
    this.load = approach(this.load, loadGoal, loadGoal > this.load ? 16 : 9, dt);
  }

  /** True while anything changes, so the stage keeps rendering. */
  get active() {
    return this.state !== 'off' || this.speed > 0.001;
  }
}
