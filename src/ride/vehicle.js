// The car as a body on the street: where it is, where it points, how it turns, what it hits.
// Speed comes from the drivetrain (the same engine and gearbox as on the show floor); this file
// turns it with the steering and keeps it out of walls.
//
// Two ways of turning:
//   grip  (the default) the tyres hold: the car goes where its wheels point, the lock closing as
//         the speed rises so that full input asks for all the grip there is and no more;
//   drift a bicycle model with tyre forces: the car has a sideways speed and a yaw rate of its
//         own; each axle's tyres slip along (the driven wheels spinning faster than the road,
//         the rear locked by the handbrake) and across (the slide), and push against the way
//         they slip with the grip their load gives them (see `combined`). The engine winds the
//         driven wheels up, the road holds them back: past the grip they spin, the revs rise and
//         the tail steps out. As in driving games, the wheel then asks for a drift angle and an
//         assist does the counter-steering and damps the swing, so a keyboard can hold a slide.
//
// Axes: +X east, +Z south. Heading 0 looks along +Z; a positive steer angle turns the car to its
// own left (heading grows). The car's left is (cos h, -sin h).

const G = 9.81;
// m/s2 of sideways grip: a sports car on track tyres (1.2 g), the grip a racing game gives its
// cars so a corner can be taken on the wheel and not only on the brakes
const GRIP = 11.8;
const LOCK = 0.61; // radians of steering lock at walking pace (35 degrees)
// seconds the hands take from straight to the lock the speed allows, and back to straight: quick,
// as a keyboard asks (a key is all or nothing), and quicker back so a correction settles
const TURN_IN = 0.14;
const TURN_OUT = 0.09;
// 1/s: how fast the body swings round to a wall it has hit (over a tenth of a second or so, not
// in one frame)
const ALIGN = 11;
// The handbrake turn (grip mode): the lock opens to HB_YAW more than the grip allows while the
// rear is locked, the tail swings out to at most HB_SLIDE, and once the rear grips again the slide
// dies away at SLIDE_BACK a second, the body turning half of it back toward its path.
const HB_YAW = 1.2;
const HB_SLIDE = 0.7;
const SLIDE_BACK = 3.5;
// A wall: the friction of metal on concrete against how hard the car is pressed in, and the drag
// of the scrape itself (1/s), so riding a wall round a bend is slower than taking the bend
const WALL_MU = 0.6;
const WALL_RUB = 0.35;
const CG = 0.5; // m, height of the centre of mass (weight transfer)
// drift mode: the slip angle full steering asks for, and the hands that hold it (steering per
// radian of slip error, and per radian a second of its change)
const DRIFT_ANGLE = 0.6;
const KP = 0.9;
const KD = 0.12;
const DAMP = 4; // 1/s: how hard the drift assist damps a change of the slip angle

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// The tyre: its grip peaks at 12 % slip along (the wheel turning that much faster or slower than
// the road) or 14 degrees across, and falls to four fifths of the peak when it slides.
const SLIP_X = 0.12;
const SLIP_Y = Math.tan(0.243);
// How hard the driven wheels are to spin up: wheels, axles and the engine's flywheel through the
// gears, as a share of the car's mass
const WHEEL_INERTIA = 0.12;

const clampA = (a) => Math.max(-1.3, Math.min(1.3, a));

/**
 * A tyre's force from its slip along and across, each over the slip at which the tyre peaks: the
 * size follows the tyre curve at the combined slip, the direction is against the way the contact
 * patch slides (a tyre spinning hard pushes forward and holds little sideways; one sliding
 * sideways holds the side and pushes little).
 * @returns {[number, number, number]} force along (+ forward), across (+ to the left), and the
 *          combined slip (1 at the peak)
 */
function combined(cap, nx, ny) {
  const n = Math.hypot(nx, ny);
  if (n < 1e-9) return [0, 0, 0];
  const f = (cap * Math.sin(1.4 * Math.atan(2.07 * n))) / n;
  return [f * nx, -f * ny, n];
}

export class Vehicle {
  /** @param {import('./collision.js').CityIndex} index */
  constructor(index) {
    this.index = index;
    this.x = 0;
    this.z = 0;
    this.heading = 0;
    this.steer = 0; // front wheel angle, radians
    this.lateral = 0; // sideways acceleration in g, + to the car's left
    this.wheelbase = 2.8;
    this.grip = GRIP; // m/s2 the tyres hold sideways (grip mode)
    this.length = 4.6;
    this.width = 1.9;
    this.mass = 1600;
    this.rearDrive = 1; // share of the drive on the rear axle (rwd 1, awd 0.6, fwd 0)
    this.bump = 0; // how hard the last contact was, 0..1 (fades)
    this.drift = false; // drift mode
    this.handbrake = 0; // 0..1
    this.vy = 0; // sideways speed in the car's own frame, m/s, + to its left
    this.yawRate = 0; // rad/s, + turning left
    this.slip = 0; // body slip angle: from where the car points to where it goes, + to its left
    this.slide = 0; // grip mode: the handbrake turn's angle, from where the car points to its path
    this.rearSlide = 0; // 0..1: how hard the rear tyres slide (smoke, marks, squeal)
    this.frontSlide = 0;
    this.spin = 0; // m/s: how much faster than the road the driven wheels turn (wheelspin)
    this.slideSpeed = 0; // m/s: how fast the tyres' contact patches scrub over the road
    this._betaWas = 0;
    this._align = 0; // radians the body still has to swing round to a wall it hit
    this._c = { x: 0, z: 0 };
  }

  /** Take the measurements of the car on the stage. */
  setCar(car) {
    const zs = car.wheels.map((w) => w.pivot.position.z);
    if (zs.length >= 2) this.wheelbase = Math.max(2.2, Math.max(...zs) - Math.min(...zs));
    this.length = car.size.z;
    this.width = car.size.x * 0.96; // the body, not the mirrors
    const drive = car.config?.drive ?? 'rwd';
    this.rearDrive = drive === 'fwd' ? 0 : drive === 'awd' ? 0.6 : 1;
  }

  place(x, z, heading) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.steer = 0;
    this.lateral = 0;
    this.vy = 0;
    this.yawRate = 0;
    this.slip = 0;
    this.rearSlide = this.frontSlide = 0;
    this.spin = this.slideSpeed = this._betaWas = 0;
    this._align = 0;
    this.slide = 0;
  }

  /** Speed across the body over the ground, m/s, + to its left (the handbrake turn included). */
  sideways(v) {
    return this.vy + v * Math.sin(this.slide);
  }

  /** Where the car is going (heading plus slip), for a camera that follows the slide. */
  get course() {
    return this.heading + this.slip;
  }

  /**
   * One step of the drive.
   * @param {number} dt seconds
   * @param {number} v speed along the car, m/s (negative in reverse)
   * @param {number} wheel steering input, -1 (right) .. 1 (left)
   * @param {number} [accel] the car's acceleration along itself, m/s2 (weight transfer)
   * @param {number} [drive] the engine's push at the driven wheels, m/s2 (the friction circle)
   * @returns {{scrub:number, keep:number, along:number}} speed lost to the tyres (m/s2), the
   *          share of the speed that survives a contact (1 = nothing hit), and in drift mode the
   *          change of the speed along the car that the slide makes (m/s2, either sign)
   */
  step(dt, v, wheel, accel = 0, drive = 0) {
    const speed = Math.abs(v);
    const dynamic = this.drift && v > 2.5;
    // Steering. Grip: full input asks for all the grip there is. Drift: a wide lock at any speed,
    // quicker hands, and the front wheels turned toward where the car is going (counter-steer).
    let limit;
    let target;
    if (this.drift) {
      limit = LOCK * (0.55 + 0.45 / (1 + (speed / 22) ** 2));
      target = wheel * limit;
      if (dynamic) {
        // Once the car slides, the wheel asks for a drift angle (full left: the tail out by
        // DRIFT_ANGLE to the right) and the hands find the steering for it, as a drifter's do:
        // the front wheels follow where the front axle is going (counter-steer), turned in
        // further while the car is straighter than asked and out while it is past it, and eased
        // by how fast the angle is changing so it settles instead of swinging.
        // The drift angle is the rear axle's slip: a car turning tightly at walking pace has its
        // middle moving sideways too, but its rear wheels roll straight.
        const a = this.wheelbase * (1 - this._frontShare());
        const front = Math.atan2(this.vy + a * this.yawRate, v);
        const beta = this._rearSlip(v);
        const rate = dt > 0 ? (beta - this._betaWas) / dt : 0;
        const goal = -wheel * DRIFT_ANGLE;
        const hands = front + KP * (beta - goal) + KD * rate;
        const w = smooth(0.05, 0.16, Math.abs(beta));
        target = target * (1 - w) + hands * w;
      }
      target = Math.max(-LOCK, Math.min(LOCK, target));
      limit = LOCK;
    } else {
      // the locked rear lets the car turn tighter than the grip: the handbrake turn
      const hb = v > 4 ? this.handbrake : 0;
      limit = Math.min(LOCK, Math.atan((this.wheelbase * this.grip * (1 + HB_YAW * hb)) / Math.max(speed * speed, 1e-3)));
      target = wheel * limit;
    }
    // from straight to the limit in TURN_IN, back toward straight in TURN_OUT
    const back = Math.abs(target) < Math.abs(this.steer) || target * this.steer < 0;
    const hands = this.drift ? 0.16 : back ? TURN_OUT : TURN_IN;
    const rate = (limit / hands) * dt;
    this.steer += Math.max(-rate, Math.min(rate, target - this.steer));
    if (Math.abs(this.steer) > limit) this.steer = Math.sign(this.steer) * limit;

    let along = 0;
    let scrub = 0;
    if (dynamic) {
      // a handbrake turn carried into drift mode goes on as the slide model's own slide
      if (this.slide !== 0) {
        this.vy += v * Math.sin(this.slide);
        this.slide = 0;
      }
      // two half steps: the tyre forces are stiff at walking pace
      for (let k = 0; k < 2; k++) along += this._slide(dt / 2, v, accel, drive) / 2;
      scrub = 0;
    } else {
      // the tyres hold
      const curve = Math.tan(this.steer) / this.wheelbase; // 1 / turning radius
      const r = v * curve; // how fast the body turns: where the front wheels point
      let path = r; // how fast the car's path turns
      // a slide left over from drift mode, or the push of a hit, dies away in a moment
      this.vy *= Math.exp(-dt * 6);
      if (!this.drift && this.handbrake > 0.05 && v > 4) {
        // The handbrake turn: the locked rear wheels let go, so the body turns as fast as the
        // wheel asks while the front tyres hold the path to what the grip allows; the difference
        // swings the tail out. Without steering the handbrake only brakes.
        const most = this.grip / v;
        path = Math.max(-most, Math.min(most, r));
        this.slide = Math.max(-HB_SLIDE, Math.min(HB_SLIDE, this.slide + (path - r) * dt));
      } else if (this.slide !== 0) {
        // the rear grips again: the slide dies away, the path turning toward where the car
        // points and the body half back toward its path, as a driver's counter-steer does
        const d = this.slide * (1 - Math.exp(-dt * SLIDE_BACK));
        this.slide = Math.abs(this.slide - d) < 1e-4 ? 0 : this.slide - d;
        this.heading += d * 0.5;
        path = r - (d * 0.5) / dt;
      }
      this.yawRate = r;
      this.slip = this.slide + (speed > 0.5 ? Math.atan2(this.vy, speed) : 0);
      this.lateral = Math.max(-1.6, Math.min(1.6, (v * path) / G));
      this.heading += r * dt;
      // no slide: the marks and the smoke stop; a hard stop at speed still scrubs the rear
      this.rearSlide = Math.max(0, this.rearSlide - dt * 4);
      this.frontSlide = Math.max(0, this.frontSlide - dt * 4);
      if (this.handbrake > 0 && speed > 1) this.rearSlide = Math.max(this.rearSlide, Math.min(1, this.handbrake * speed / 12));
      const across = Math.abs(Math.sin(this.slide)) * speed;
      if (across > 0.5) this.rearSlide = Math.max(this.rearSlide, Math.min(1, across / 6));
      // How fast the rubber scrubs, for the smoke and the squeal. Locked wheels skid at the car's
      // speed, but a lock-up smokes as a puff, not as a drift's cloud: a third of it counts.
      this.slideSpeed = Math.max(this.handbrake * speed * 0.35, Math.abs(this.vy), across);
      // the tyres scrub speed in a bend, and more as the tail slides across the road
      scrub = Math.abs(this.lateral) * 0.55 + Math.abs(Math.sin(this.slide)) * 0.45 * G;
      // Drift mode from a standstill: the driven wheels can spin up on the spot (a burnout).
      if (this.drift && v >= 0) {
        along = this._spinUp(dt, v, drive);
        if (this.spin > 0.5) {
          this.rearSlide = Math.max(this.rearSlide, this.rearDrive > 0 ? Math.min(1, this.spin / 5) : 0);
          this.frontSlide = Math.max(this.frontSlide, this.rearDrive < 1 ? Math.min(1, this.spin / 5) : 0);
          this.slideSpeed = Math.max(this.slideSpeed, this.spin);
        }
      } else {
        this.spin = 0;
      }
    }
    // the swing round to a wall, spread over a few frames
    if (this._align !== 0) {
      const d = this._align * (1 - Math.exp(-dt * ALIGN));
      this.heading += d;
      this._align = Math.abs(this._align - d) < 1e-4 ? 0 : this._align - d;
    }
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    const lx = fz; // the car's left
    const lz = -fx;
    // the car goes along its path: where it points, turned by the handbrake turn's slide
    const px = this.slide ? Math.sin(this.heading + this.slide) : fx;
    const pz = this.slide ? Math.cos(this.heading + this.slide) : fz;
    this.x += (px * v + lx * this.vy) * dt;
    this.z += (pz * v + lz * this.vy) * dt;
    // the handbrake drags the locked rear wheels along the road (in the slide model, the tyres do)
    if (!dynamic && this.handbrake > 0 && speed > 0.3) scrub += this.handbrake * 0.62 * G * (1 - this._frontShare());

    // Contacts: the body's footprint, a box, against walls, outlines, trunks and posts.
    let keep = 1;
    this.bump = Math.max(0, this.bump - dt * 2.5);
    const c = this._c;
    c.x = this.x;
    c.z = this.z;
    const hit = this.index.resolveBox(c, fx, fz, this.length / 2, this.width / 2);
    if (hit) {
      this.x = c.x;
      this.z = c.z;
      // The car's velocity over the ground, split against the wall: the part into it is taken
      // (and a little given back as a bounce), the part along it scrapes on, losing speed to
      // friction in proportion to how hard the car was pressed in. A glancing touch keeps most
      // of the speed and swings the nose along the wall; a square hit stops the car. Pressed
      // along a wall round a bend, the scrape costs speed every frame it lasts.
      const vx = px * v + lx * this.vy;
      const vz = pz * v + lz * this.vy;
      const vs = Math.hypot(vx, vz);
      const vn = vx * hit.nx + vz * hit.nz; // negative: into the wall
      if (vn < -0.05 && vs > 0.1) {
        const into = -vn / vs;
        const tnx = vx - vn * hit.nx;
        const tnz = vz - vn * hit.nz;
        const tl = Math.hypot(tnx, tnz);
        const scrape = tl > 1e-3 ? Math.max(0, 1 - (WALL_MU * -vn) / tl) * Math.exp(-dt * WALL_RUB) : 0;
        const bounce = 0.18 * Math.min(1, 6 / Math.max(1, -vn)); // hard hits bounce less, as metal folds
        const wx = tnx * scrape - bounce * vn * hit.nx;
        const wz = tnz * scrape - bounce * vn * hit.nz;
        const along = wx * fx + wz * fz;
        keep = Math.abs(v) > 0.05 ? Math.max(0, along / v) : 1;
        this.vy = wx * lx + wz * lz;
        this.slide = 0; // the wall has the slide now: what is left is speed along and across
        if (Math.hypot(wx, wz) > 0.8) {
          const go = Math.atan2(wx, wz) + (v < 0 ? Math.PI : 0);
          const turn = Math.atan2(Math.sin(go - this.heading), Math.cos(go - this.heading));
          // the nose swings along the wall over the next frames (ALIGN), not in this one; each
          // contact asks again from where the body is now, so a long scrape does not add up
          this._align = turn * Math.min(1, 0.6 * (1 - into) + 0.1);
        }
        this.yawRate *= 0.4;
        this.bump = Math.max(this.bump, Math.min(1, -vn * 0.09));
      }
    }
    // The edge of the map is a wall too.
    const b = this.index.bounds;
    const m = 30;
    const cx = Math.min(b.maxX - m, Math.max(b.minX + m, this.x));
    const cz = Math.min(b.maxZ - m, Math.max(b.minZ + m, this.z));
    if (cx !== this.x || cz !== this.z) {
      this.x = cx;
      this.z = cz;
      keep = Math.min(keep, 0.9);
      this.vy *= 0.5;
      this.edge = true;
    } else {
      this.edge = false;
    }
    this._betaWas = this._rearSlip(v);
    return { scrub, keep, along };
  }

  /**
   * Below walking pace in drift mode: the driven wheels against the road, straight ahead only.
   * @returns {number} the change of the speed along the car the tyres make (m/s2)
   */
  _spinUp(dt, u, push) {
    const m = this.mass;
    const share = this.rearDrive > 0 ? 1 - this._frontShare() : this._frontShare();
    const cap = (this.rearDrive > 0 && this.rearDrive < 1 ? 1 : share) * 1.02 * m * G;
    const U = Math.max(u, 3);
    const [fx] = combined(cap, this.spin / (SLIP_X * U), 0);
    const D = Math.max(0, push) * m;
    const stiff = (cap * 2.9) / (SLIP_X * U);
    this.spin = Math.max(0, this.spin + (dt * (D - fx)) / (m * WHEEL_INERTIA + dt * stiff));
    if (this.handbrake > 0.5 && this.rearDrive === 1) this.spin = 0;
    return fx / m - Math.max(0, push);
  }

  /** The rear axle's slip angle (radians, + when the rear moves to the car's left). */
  _rearSlip(v) {
    if (Math.abs(v) < 0.5) return 0;
    const bb = this.wheelbase * this._frontShare();
    return Math.atan2(this.vy - bb * this.yawRate, Math.abs(v));
  }

  /** Share of the weight on the front axle (the centre of mass a little ahead of the middle). */
  _frontShare() {
    return 0.52;
  }

  /**
   * The bicycle model, one step: sideways speed and yaw rate from the two axles' tyre forces.
   * @returns {number} the change of the speed along the car (m/s2) the slide makes
   */
  _slide(dt, u, accel, push) {
    const L = this.wheelbase;
    const a = L * (1 - this._frontShare()); // centre of mass to the front axle
    const bb = L - a; // to the rear axle
    const m = this.mass;
    const Iz = m * a * bb * 1.1;
    // weight on each axle, moved forward under braking and back under the throttle
    const shift = (m * accel * CG) / L;
    const Fzf = Math.max(0.2 * m * G, (m * G * bb) / L - shift);
    const Fzr = Math.max(0.2 * m * G, (m * G * a) / L + shift);
    const capF = 1.05 * Fzf;
    const capR = 1.0 * Fzr;
    const r = this.yawRate;
    const vy = this.vy;
    const d = this.steer;
    const hb = this.handbrake;
    // which wheels the engine turns (an all-wheel-drive car's handbrake opens the centre clutch)
    const rearDriven = this.rearDrive > 0 && !(this.rearDrive < 1 && hb > 0.3);
    const frontDriven = this.rearDrive < 1;
    // slip along: the driven wheels by their spin, the rear held back by the handbrake
    const U = Math.max(u, 3);
    const sxR = (rearDriven ? this.spin : 0) - hb * u;
    const sxF = frontDriven ? this.spin : 0;
    const af = clampA(Math.atan2(vy + a * r, u) - d);
    const ar = clampA(Math.atan2(vy - bb * r, u));
    const [fxF, fyF, nF] = combined(capF, sxF / (SLIP_X * U), Math.tan(af) / SLIP_Y);
    const [fxR, fyR, nR] = combined(capR, sxR / (SLIP_X * U), Math.tan(ar) / SLIP_Y);
    // The driven wheels: the engine's push winds them up, the road's grip holds them back
    // (solved implicitly: the grip answers a change of spin within a few milliseconds).
    const D = Math.max(0, push) * m;
    const held = (rearDriven ? fxR : 0) + (frontDriven ? fxF : 0);
    const stiff = ((rearDriven ? capR : 0) + (frontDriven ? capF : 0)) * 2.9 / (SLIP_X * U);
    this.spin = Math.max(0, this.spin + (dt * (D - held)) / (m * WHEEL_INERTIA + dt * stiff));
    if (rearDriven && !frontDriven && hb > 0.5) this.spin = 0; // locked under the handbrake
    const sd = Math.sin(d);
    const cd = Math.cos(d);
    const Fyf = fyF * cd + fxF * sd; // the front tyres' force across the car
    const Fxf = fxF * cd - fyF * sd; // and along it
    const Fyr = fyR;
    const ay = (Fyf + Fyr) / m;
    let dr = (a * Fyf - bb * Fyr) / Iz;
    // Drift assist, as driving games give it: while the car slides, a hand on the yaw damps how
    // fast the slip angle changes (it leaves a steady drift alone: there the slip holds still),
    // and past 50 degrees it turns the car back so it does not spin round.
    const sliding = smooth(0.05, 0.16, Math.abs(ar));
    const betaRate = ay / Math.max(u, 1) - r; // d(slip)/dt
    dr += sliding * DAMP * betaRate;
    const over = Math.abs(ar) - 0.87;
    if (over > 0) dr += Math.sign(ar) * over * 30;
    this.vy += (ay - u * r) * dt;
    this.yawRate += dr * dt;
    this.heading += this.yawRate * dt;
    this.slip = Math.atan2(this.vy, u);
    this.lateral = ay / G;
    // how hard each axle slides: from the tyre's peak (combined slip 1) to well past it
    this.rearSlide = Math.min(1, Math.max(0, (nR - 0.9) / 0.9));
    this.frontSlide = Math.min(1, Math.max(0, (nF - 0.9) / 0.9));
    // the rear contact patches' speed over the road: across, and along (spin or lock)
    this.slideSpeed = Math.hypot(vy - bb * r, sxR);
    // Along the car: the tyres' own forces, less the engine's push the drivetrain has already
    // given the speed (what the tyres cannot put down is spin, not speed), and the slide's trade
    // between speed along and across (v r).
    return vy * r + (fxR + Fxf) / m - Math.max(0, push);
  }
}
