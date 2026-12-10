// The handbrake turn, measured: on the race track's start straight the test driver gets up to
// speed, turns in with full lock and the handbrake held, lets go and straightens. Prints the slide,
// the turn, the speed lost and the largest step of any of them (a snap would show as one).
//   node tools/test/handbrake.mjs 9334 [holdSeconds=0.6] [steer=1]
import { connect } from './cdp.mjs';

const [port, hold = '0.6', steer = '1'] = process.argv.slice(2);
const page = await connect(Number(port));
await page.ev(`location.search = '?race=port&event=port-time'`).catch(() => {});
await page.sleep(3000);
await page.waitFor(`__show?.app?.ride?.race && document.getElementById('loader').classList.contains('is-hidden')`, 120000);
await page.sleep(500);
await page.key('Enter', 'Enter', 13);
await page.waitFor(`__show.app.ride.race.state === 'go'`, 40000);
const script = [
  { for: 3.2, line: true, grip: 10.4 },
  { for: +hold, steer: +steer, gas: 0, hand: 1 },
  { for: 1.6, steer: 0, gas: 0.6 },
];
const log = await page.ev(`__show.drive(${JSON.stringify(script)}, { every: 1 / 60 })`);
const t0 = 3.2;
const rows = log.filter((l) => l.t >= t0 - 0.05);
const pick = (t) => rows.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
const a = pick(t0);
const b = pick(t0 + +hold);
const c = pick(t0 + +hold + 1.6);
let maxSlip = 0;
let maxStep = 0;
let maxSteerStep = 0;
for (let i = 1; i < rows.length; i++) {
  maxSlip = Math.max(maxSlip, Math.abs(rows[i].slip));
  maxStep = Math.max(maxStep, Math.abs(rows[i].hdg - rows[i - 1].hdg));
  maxSteerStep = Math.max(maxSteerStep, Math.abs(rows[i].slip - rows[i - 1].slip));
}
console.log(JSON.stringify({
  start: { kmh: a.kmh, hdg: a.hdg },
  released: { kmh: b.kmh, hdg: b.hdg, slip: b.slip, turnedDeg: +(b.hdg - a.hdg).toFixed(1) },
  end: { kmh: c.kmh, hdg: c.hdg, slip: c.slip, turnedDeg: +(c.hdg - a.hdg).toFixed(1) },
  maxSlipDeg: maxSlip,
  maxHeadingStepDeg: +maxStep.toFixed(2),
  maxSlipStepDeg: +maxSteerStep.toFixed(2),
  maxRoll: Math.max(...rows.map((r) => Math.abs(r.roll))),
  walls: rows.filter((r) => r.bump > 0.05).length,
}));
console.log(rows.filter((_, i) => i % 6 === 0).map((r) => `${r.t.toFixed(2)} ${r.kmh} hdg ${r.hdg} slip ${r.slip} lat ${r.latG} rear ${r.rear} roll ${r.roll}`).join('\n'));
page.close();
