// Handling on the race track, measured. Test drivers lap Port Nocturne: alone (Time Attack) with
// smooth steering, as a keyboard player (full lock or none, after a reaction time), as a keyboard
// player who never brakes; among rivals (Pure Race) and in the fight (Combat Race). The logs are
// read for what a player feels and sees: lap time, grip, wall contacts, how far the car runs wide,
// how much it weaves, and the glitches: a jump of the car, a snap of its heading in one frame, a
// jolt of its speed; and the rivals' wall contacts.
//   electron tools/test/devwin --remote-debugging-port=9334   (DEVWIN_URL http://localhost:5173/?race=port)
//   node tools/test/handling.mjs 9334 <out.json> [seconds=80] [scenarios=smooth,keys,wild,combat] [plan grip=8.5]
//   scenarios: smooth, keys, wild, pure, combat; plan grip: the corner grip the driver plans for
import { writeFileSync } from 'node:fs';
import { connect } from './cdp.mjs';

const [port, out, secs = '80'] = process.argv.slice(2);
const page = await connect(Number(port));

async function fresh(event) {
  await page.ev(`location.search = '?race=port&event=${event}'`).catch(() => {});
  await page.sleep(3000);
  await page.waitFor(`__show?.app?.ride?.race && document.getElementById('loader').classList.contains('is-hidden')`, 120000);
  await page.sleep(500);
  await page.key('Enter', 'Enter', 13); // start the engine on the grid
  await page.waitFor(`__show.app.ride.race.state === 'go'`, 40000);
}

const track = async () =>
  page.ev(`(() => {
    const t = __show.app.ride.track, c = t.centre;
    const radii = Array.from(c.curv, (k) => 1 / Math.max(1e-5, Math.abs(k)));
    const bins = [20, 30, 45, 60, 90, 150, 300].map((r) => [r, radii.filter((x) => x < r).length * c.step]);
    let w = 0; for (const x of c.w) w += x;
    return { length: +c.length.toFixed(0), step: +c.step.toFixed(2), minRadius: +Math.min(...radii).toFixed(1), metresTighterThan: bins, meanWidth: +(w / c.count).toFixed(1) };
  })()`);

async function run(label, part, event = 'port-pure') {
  await fresh(event);
  // count the rivals' wall contacts (rising edges of their bump), frame by frame
  await page.ev(`(() => { const c = __show.app.ride.combat; if (!c) return; c.__wallHits = 0; const orig = c._wallDamage.bind(c); c._wallDamage = function (dt) { for (const car of this._cars ?? []) { if (car.isPlayer) continue; const b = car.vehicle.bump; if (b > (car.__bw ?? 0) + 0.02) this.__wallHits++; car.__bw = b; } return orig(dt); }; })()`);
  const log = await page.ev(`__show.drive([${JSON.stringify(part)}], { every: 0.1 })`, { awaitPromise: true, timeout: 600000 });
  const rivals = await page.ev(`(() => { const c = __show.app.ride.combat; if (!c?.rules?.rivals) return null; const n = __show.app.ride.track.centre.count; return { wallHits: c.__wallHits, cars: c.rivals.map((r) => ({ name: r.name, laps: +(r.progress / n).toFixed(2), hp: Math.round(r.health), wrecked: !!r.wreck })) }; })()`);
  const race = await page.ev(`(() => { const r = __show.app.ride.race; return { lap: r.lap, laps: r.lapTimes, progress: r.progress, count: __show.app.ride.track.centre.count }; })()`);
  // contacts: rising edges of the bump
  let hits = 0;
  let hard = 0;
  for (let i = 1; i < log.length; i++) {
    if (log[i].bump > log[i - 1].bump + 0.02) {
      hits++;
      if (log[i].bump > 0.3) hard++;
    }
  }
  // weave: steering sign flips per second while the speed is over 100 km/h and the road straight
  let flips = 0;
  let fast = 0;
  for (let i = 1; i < log.length; i++) {
    if (log[i].kmh < 100) continue;
    fast += 0.1;
    if (Math.sign(log[i].steer) !== Math.sign(log[i - 1].steer) && Math.abs(log[i].steer - log[i - 1].steer) > 0.3) flips++;
  }
  const kmh = log.map((l) => l.kmh);
  const lat = log.map((l) => Math.abs(l.latG));
  const sum = {
    label,
    lapTime: race.laps[0] ?? null,
    progressLaps: +(race.progress / race.count).toFixed(3),
    meanKmh: +(kmh.reduce((a, b) => a + b, 0) / kmh.length).toFixed(1),
    maxKmh: Math.max(...kmh),
    maxLatG: Math.max(...lat),
    wallHits: hits,
    hardHits: hard,
    weavePerSecondFast: +(flips / Math.max(1, fast)).toFixed(2),
    maxOff: Math.max(...log.map((l) => l.off)),
    maxJump: Math.max(...log.map((l) => l.jump)),
    maxYawStepDeg: Math.max(...log.map((l) => l.yawStep)),
    maxJolt: Math.max(...log.map((l) => l.jolt)),
    stuckSeconds: +(log.filter((l, i) => i > 50 && l.kmh < 15).length * 0.1).toFixed(1),
    endHp: log.at(-1).hp,
    wrecks: log.filter((l, i) => i && l.wreck && !log[i - 1].wreck).length,
    rivals,
  };
  console.log(JSON.stringify(sum));
  return { sum, log };
}

const which = (process.argv[5] ?? 'smooth,keys,wild,combat').split(',');
// the corner grip the test driver plans for (m/s2): a little under what the tyres hold
const plan = +(process.argv[6] ?? 8.5);
const SCEN = {
  smooth: ['smooth steering', { for: +secs, line: true, grip: plan }, 'port-time'],
  keys: ['keyboard', { for: +secs, line: true, keys: true, react: 0.12, grip: plan }, 'port-time'],
  wild: ['keyboard, no braking', { for: +secs, line: true, keys: true, react: 0.12, grip: 40 }, 'port-time'],
  pure: ['keyboard among rivals', { for: +secs, line: true, keys: true, react: 0.12, grip: plan }, 'port-pure'],
  combat: ['keyboard in the fight', { for: +secs, line: true, keys: true, react: 0.12, grip: plan }, 'port-combat'],
};
await fresh('port-pure');
const result = { track: await track() };
console.log(JSON.stringify(result.track));
for (const k of which) result[k] = await run(...SCEN[k]);
result.errors = page.logs.filter((l) => /^(error|exception)/.test(l));
console.log('page errors', JSON.stringify(result.errors.slice(0, 12)));
writeFileSync(out, JSON.stringify(result));
page.close();
