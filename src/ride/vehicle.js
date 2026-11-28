// The car as a body on the street: where it is, where it points, how it turns, what it hits.
// Speed comes from the drivetrain (the same engine and gearbox as on the show floor); this file
// turns it with the steering and keeps it out of walls.
//
// Axes: +X east, +Z south. Heading 0 looks along +Z; a positive steer angle turns the car to its
// own left (heading grows).

const GRIP = 9.6; // m/s2 of sideways grip: a sports car on dry asphalt
const LOCK = 0.61; // radians of steering lock at walking pace (35 degrees)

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
    this.length = 4.6;
    this.radius = 0.92;
    this.bump = 0; // how hard the last contact was, 0..1 (fades)
    this._c = { x: 0, z: 0 };
  }

  /** Take the measurements of the car on the stage. */
  setCar(car) {
    const zs = car.wheels.map((w) => w.pivot.position.z);
    if (zs.length >= 2) this.wheelbase = Math.max(2.2, Math.max(...zs) - Math.min(...zs));
    this.length = car.size.z;
    this.radius = car.size.x * 0.47;
  }

  place(x, z, heading) {
    this.x = x;
    this.z = z;
    this.heading = heading;
    this.steer = 0;
    this.lateral = 0;
  }

  /**
   * One step of the drive.
   * @param {number} dt seconds
   * @param {number} v speed along the car, m/s (negative in reverse)
   * @param {number} wheel steering input, -1 (right) .. 1 (left)
   * @returns {{scrub:number, keep:number}} speed lost to the tyres (m/s2) and the share of the
   *          speed that survives a contact (1 = nothing hit)
   */
  step(dt, v, wheel) {
    const speed = Math.abs(v);
    // Full input asks for all the grip there is and no more: the lock closes as speed rises.
    const limit = Math.min(LOCK, Math.atan((this.wheelbase * GRIP) / Math.max(speed * speed, 1e-3)));
    const target = wheel * limit;
    // about a third of a second from straight to the limit, a little quicker back
    const rate = (limit / (Math.abs(target) < Math.abs(this.steer) ? 0.22 : 0.3)) * dt;
    this.steer += Math.max(-rate, Math.min(rate, target - this.steer));
    if (Math.abs(this.steer) > limit) this.steer = Math.sign(this.steer) * limit;

    const curve = Math.tan(this.steer) / this.wheelbase; // 1 / turning radius
    this.heading += v * curve * dt;
    this.lateral = (v * v * curve) / 9.81;
    const fx = Math.sin(this.heading);
    const fz = Math.cos(this.heading);
    this.x += fx * v * dt;
    this.z += fz * v * dt;

    // Contacts: three circles along the body.
    let keep = 1;
    this.bump = Math.max(0, this.bump - dt * 2.5);
    const reach = this.length * 0.5 - this.radius;
    const lead = v >= 0 ? 1 : -1;
    for (const at of [lead, 0, -lead]) {
      const c = this._c;
      c.x = this.x + fx * reach * at;
      c.z = this.z + fz * reach * at;
      const hit = this.index.resolve(c, this.radius);
      if (!hit) continue;
      this.x = c.x - fx * reach * at;
      this.z = c.z - fz * reach * at;
      // how squarely the car was driving into it
      const into = -(fx * hit.nx + fz * hit.nz) * Math.sign(v || 1);
      if (into > 0) {
        keep = Math.min(keep, Math.max(0, 1 - hit.depth * (1.2 + 5 * into)));
        this.bump = Math.max(this.bump, Math.min(1, into * speed * 0.12));
        // a glancing touch turns the nose along the wall
        if (at === lead) {
          const turn = hit.nx * Math.cos(this.heading) - hit.nz * Math.sin(this.heading);
          this.heading += Math.sign(turn) * Math.min(0.5, hit.depth * 0.6) * lead;
        }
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
      this.edge = true;
    } else {
      this.edge = false;
    }
    return { scrub: Math.abs(this.lateral) * 0.55, keep };
  }
}
