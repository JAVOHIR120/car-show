// Check a track's centre line by numbers before building it: length, the tightest bends, and the
// closest approach of parts of the track that are far apart along it (barriers must not meet).
//   node tools/game/track-check.mjs port
import { sampleLoop } from '../../src/game/trackGeom.js';

const id = process.argv[2] ?? 'port';
const def = (await import(`../../src/game/tracks/${id}.points.js`)).default;
const c = sampleLoop(def.points, 1);
const shoulder = def.shoulder ?? 2.4;
console.log(`${id}: ${Math.round(c.length)} m, ${c.count} samples`);
// bends
const bends = [];
let inBend = false;
let peak = 0;
let at = 0;
for (let i = 0; i < c.count; i++) {
  const k = Math.abs(c.curv[i]);
  if (k > 1 / 200) {
    if (!inBend) {
      inBend = true;
      peak = 0;
    }
    if (k > peak) {
      peak = k;
      at = i;
    }
  } else if (inBend) {
    inBend = false;
    bends.push({ at, radius: Math.round(1 / peak), dir: c.curv[at] > 0 ? 'L' : 'R', x: Math.round(c.x[at]), z: Math.round(c.z[at]), w: c.w[at].toFixed(1) });
  }
}
console.log('bends (sample, radius m, direction, x z, width):');
for (const b of bends) console.log(`  ${b.at}\tR${b.radius}\t${b.dir}\t${b.x},${b.z}\tw${b.w}`);
// the closest approach between samples more than 120 m apart along the track
let worst = { d: Infinity };
for (let i = 0; i < c.count; i += 2) {
  for (let j = i + 120; j < c.count - 0; j += 2) {
    const along = Math.min(j - i, c.count - (j - i));
    if (along < 120) continue;
    const d = Math.hypot(c.x[i] - c.x[j], c.z[i] - c.z[j]) - (c.w[i] / 2 + shoulder + 0.6) - (c.w[j] / 2 + shoulder + 0.6);
    if (d < worst.d) worst = { d, i, j, xi: Math.round(c.x[i]), zi: Math.round(c.z[i]), xj: Math.round(c.x[j]), zj: Math.round(c.z[j]) };
  }
}
console.log('closest far parts (gap between barrier backs, m):', worst);
// a barrier fold: an offset larger than the radius on the inside
let fold = 0;
for (let i = 0; i < c.count; i++) {
  const r = 1 / Math.max(1e-6, Math.abs(c.curv[i]));
  if (c.w[i] / 2 + shoulder + 0.6 > r * 0.9) fold++;
}
console.log('samples where the inside barrier would fold:', fold);
