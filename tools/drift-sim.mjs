// The street drive without a browser: the real drivetrain (src/sim) and the real car body
// (src/ride/vehicle.js) on an endless flat square, driven by a script, at the game's own step.
// For tuning grip and drift by numbers.
//
//   node tools/drift-sim.mjs [car] [scenario]
//   car: bmw-m4 | aventador | concept-gt | nexia2      scenario: see SCENARIOS below
import { CARS } from '../src/cars.js';
import { Drivetrain } from '../src/sim/drivetrain.js';
import { Vehicle } from '../src/ride/vehicle.js';

const STEP = 1 / 120;
const WHEELBASE = { 'bmw-m4': 2.81, aventador: 2.7, 'concept-gt': 2.75, nexia2: 2.52 };

const SCENARIOS = {
  // tap the handbrake at 60 km/h with the wheel to the left, then hold the throttle and the left key
  hand: [{ for: 3.2, gas: 1 }, { for: 0.4, hand: 1, steer: 1 }, { for: 4, gas: 1, steer: 1 }, { for: 2.5, gas: 0.5, steer: 0 }],
  // the same, holding half throttle
  handHalf: [{ for: 3.2, gas: 1 }, { for: 0.4, hand: 1, steer: 1 }, { for: 4, gas: 0.6, steer: 1 }, { for: 2.5, gas: 0.4, steer: 0 }],
  // into the turn, then the wheel straight with full throttle (the car should come out)
  handStraight: [{ for: 3.2, gas: 1 }, { for: 0.4, hand: 1, steer: 1 }, { for: 3, gas: 1, steer: 0 }],
  // a power-over: full throttle and the wheel at speed, no handbrake
  power: [{ for: 3.2, gas: 1 }, { for: 0.3, gas: 0.2, steer: 1 }, { for: 4, gas: 1, steer: 1 }],
  // a front-drive car's drift: the handbrake held through the bend
  handHold: [{ for: 3.2, gas: 1 }, { for: 1.6, hand: 1, steer: 1, gas: 0.4 }, { for: 2.5, gas: 0.6, steer: 0.5 }],
  // a straight launch
  launch: [{ for: 5, gas: 1 }],
  // grip mode: a fast bend
  grip: [{ for: 4, gas: 1, drift: false }, { for: 3, gas: 0.5, steer: 1 }],
};

const carId = process.argv[2] ?? 'bmw-m4';
const scenario = process.argv[3] ?? 'hand';
const config = CARS.find((c) => c.id === carId);
const sim = new Drivetrain({ ...config.drivetrain });
const v = new Vehicle({ resolveBox: () => null, bounds: { minX: -1e6, maxX: 1e6, minZ: -1e6, maxZ: 1e6 } });
v.wheelbase = WHEELBASE[carId] ?? 2.7;
const drive = config.drive ?? 'rwd';
v.rearDrive = drive === 'fwd' ? 0 : drive === 'awd' ? 0.6 : 1;
v.drift = true;
sim.state = 'running';
sim.rpm = config.drivetrain.idleRpm;

const input = { gas: 0, brake: 0, steer: 0, hand: 0 };
let throttle = 0;
let tc = 1;
let shiftWait = 0;
const approach = (x, t, rate, dt) => x + (t - x) * (1 - Math.exp(-rate * dt));

function gearFor(target) {
  const s = sim.spec;
  const g = sim.gear;
  if (g === 0) return target > 0.03 || sim.speed > 1 ? 1 : 0;
  const f = sim.rpm / s.redline;
  if (v.drift) {
    if (g < s.gears.length && f > 0.97) return g + 1;
    if (g > 1 && f < 0.3) return g - 1;
    return g;
  }
  if (g < s.gears.length && f > 0.56 + 0.38 * target) return g + 1;
  if (g > 1 && f < 0.24 + 0.2 * target) return g - 1;
  if (g > 1 && target > 0.92 && sim.lockedRpm(g - 1) < s.redline * 0.8) return g - 1;
  return g;
}

// the same as Ride.control / Ride.move (src/ride/ride.js)
function step(dt) {
  sim.brake = input.brake;
  shiftWait -= dt;
  if (!sim.shifting && shiftWait <= 0) {
    const sliding = v.drift && sim.gear >= 1 && (Math.abs(v.slip) > 0.1 || input.hand > 0);
    if (sliding) {
      if (sim.gear < sim.spec.gears.length && sim.rpm > sim.spec.redline * 0.985 && sim.shiftUp()) shiftWait = 0.4;
    } else {
      const want = gearFor(input.gas);
      if (want !== sim.gear && (want > sim.gear ? sim.shiftUp() : sim.shiftDown())) shiftWait = 0.4;
    }
  }
  const want = v.drift ? Math.max(0.3, Math.min(1, 1 - (v.spin - 4) / 5)) : 1;
  tc += (want - tc) * (1 - Math.exp(-dt * (want < tc ? 14 : 5)));
  throttle = approach(throttle, input.gas * tc, 16, dt);
  sim.throttle = throttle;
  sim.update(dt);
  v.handbrake += Math.max(-dt / 0.15, Math.min(dt / 0.1, input.hand - v.handbrake));
  const r = v.step(dt, sim.speed, input.steer, sim.accel, sim.push ?? 0);
  if (r.keep < 1) sim.speed *= r.keep;
  if (r.scrub > 0.01 && sim.speed > 0) sim.speed = Math.max(0, sim.speed - r.scrub * dt);
  sim.speed = Math.max(0, sim.speed + r.along * dt);
  sim.spin = v.spin;
}

const deg = (a) => ((a * 180) / Math.PI).toFixed(0).padStart(4);
let t = 0;
let next = 0;
const rows = [];
let maxSlip = 0;
for (const part of SCENARIOS[scenario]) {
  Object.assign(input, { gas: 0, brake: 0, steer: 0, hand: 0 }, part);
  if (part.drift !== undefined) v.drift = part.drift;
  const n = Math.round(part.for / STEP);
  for (let i = 0; i < n; i++) {
    step(STEP);
    t += STEP;
    maxSlip = Math.max(maxSlip, Math.abs(v.slip));
    if (t >= next - 1e-9) {
      next += 0.25;
      rows.push(
        `${t.toFixed(2).padStart(5)}  ${(sim.speed * 3.6).toFixed(0).padStart(3)} km/h  g${sim.gear} ${String(Math.round(sim.rpm)).padStart(4)} rpm  spin ${sim.spin.toFixed(1).padStart(4)}  slip${deg(v.slip)}  yaw ${v.yawRate.toFixed(2).padStart(5)}  steer${deg(v.steer)}  R ${v.rearSlide.toFixed(2)} F ${v.frontSlide.toFixed(2)}  ${v.lateral.toFixed(2).padStart(5)} g  hdg${deg(v.heading)}`,
      );
    }
  }
}
console.log(`${carId} · ${scenario}`);
console.log(rows.join('\n'));
console.log(`max slip ${deg(maxSlip)} deg`);
