// Check every built rpm loop for seamlessness: decode the shipped MP3 and compare the audio
// right after loopStart with the audio right after loopEnd (they must be the same waveform),
// and measure the step across the wrap against the loop's own sample-to-sample steps.
// usage: node tools/audio/verify-loops.mjs <set-id>
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, mono, SR } from './lib.mjs';
import { findPops } from './pops.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const id = process.argv[2];
const set = JSON.parse(readFileSync(join(root, 'src/audio/sets', `${id}.json`), 'utf8'));
let worst = 1;
for (const l of [...set.loops, ...(set.loopsOff ?? [])]) {
  const x = mono(decode(join(root, 'public/audio', id, l.file), 0, 0, 2));
  const a = Math.round(l.loopStart * SR);
  const b = Math.round(l.loopEnd * SR);
  const W = Math.round(0.03 * SR);
  let num = 0;
  let e0 = 0;
  let e1 = 0;
  for (let i = 0; i < W && b + i < x.length; i++) {
    num += x[a + i] * x[b + i];
    e0 += x[a + i] ** 2;
    e1 += x[b + i] ** 2;
  }
  const corr = num / Math.sqrt(e0 * e1 + 1e-20);
  // A crack inside the loop would come round again and again.
  const frozen = b - a > 0.45 * SR ? findPops(x.subarray(a, b), { minExcess: 16 }).length : 0;
  if (frozen) console.log(`  note: ${l.file} holds ${frozen} crack(s) that repeat with the loop`);
  // Typical step between neighbouring samples inside the loop, and the step across the wrap.
  let stepSum = 0;
  for (let i = a + 1; i < b; i++) stepSum += Math.abs(x[i] - x[i - 1]);
  const typical = stepSum / (b - a - 1);
  const wrap = Math.abs(x[a] - x[b - 1]);
  worst = Math.min(worst, corr);
  console.log(
    `${l.file}  rpm ${String(l.rpm).padStart(5)}  loop ${(l.loopEnd - l.loopStart).toFixed(3)}s  start/end similarity ${corr.toFixed(4)}  wrap step ${(wrap / typical).toFixed(2)}x typical`,
  );
}
console.log(worst > 0.98 ? `PASS: all loops seamless (worst similarity ${worst.toFixed(4)})` : `CHECK: worst similarity ${worst.toFixed(4)}`);
