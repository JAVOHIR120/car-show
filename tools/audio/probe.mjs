// Print the tracked firing frequency (and rpm) over a time range, to pick loop windows.
// usage: node tools/audio/probe.mjs <file> <from> <to> <expectedHz> <rpmPerHz> [step=0.25] [tol=0.1]
import { decode, mono, trackComb, median, rmsDb, SR } from './lib.mjs';

const [file, fromArg, toArg, hzArg, kArg, stepArg = '0.25', tolArg = '0.1'] = process.argv.slice(2);
const from = Number(fromArg);
const to = Number(toArg);
const x = mono(decode(file, from, to, 1));
const track = trackComb(x, Number(hzArg), { tol: Number(tolArg), sub: Number(process.env.COMB_SUB ?? 4) });
const per = median(track.period, 3);
const step = Number(stepArg);
let next = 0;
const rows = [];
for (let i = 0; i < track.t.length; i++) {
  const t = track.t[i] / SR;
  if (t < next) continue;
  next = t + step;
  const hz = SR / per[i];
  const a = Math.max(0, Math.round(track.t[i] - 0.1 * SR));
  const b = Math.min(x.length, Math.round(track.t[i] + 0.1 * SR));
  rows.push(`${(from + t).toFixed(2).padStart(7)}s  ${hz.toFixed(1).padStart(6)} Hz  ${(hz * Number(kArg)).toFixed(0).padStart(5)} rpm  conf ${track.conf[i].toFixed(2)}  ${rmsDb(x, a, b).toFixed(1)} dB`);
}
console.log(rows.join('\n'));
