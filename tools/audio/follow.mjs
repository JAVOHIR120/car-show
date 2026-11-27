// Follow the firing frequency from a point where it is KNOWN (an idle of known speed) to a
// point where it is not, without ever letting go of the line: the comb tracker moves a few
// percent per 10 ms, so it cannot jump to another harmonic. Runs backwards in time when
// <from> is later than <to> (the audio is reversed), which is how one walks from the idle
// after a blip back up to the top of that blip.
// usage: node tools/audio/follow.mjs <file> <from> <to> <firingHzAtFrom> <rpmPerHz> [combSub=4] [tol=0.05]
import { decode, mono, trackComb, median, SR } from './lib.mjs';

const [file, fromArg, toArg, hzArg, kArg, subArg = '4', tolArg = '0.05'] = process.argv.slice(2);
const from = Number(fromArg);
const to = Number(toArg);
const back = from > to;
const a = Math.min(from, to);
const b = Math.max(from, to);
let x = mono(decode(file, a, b, 1));
if (back) x = Float32Array.from(x).reverse();
const track = trackComb(x, Number(hzArg), { tol: Number(tolArg), sub: Number(subArg) });
const per = median(track.period, 3);
const rows = [];
let next = 0;
for (let i = 0; i < track.t.length; i++) {
  const t = track.t[i] / SR;
  if (t < next) continue;
  next = t + 0.25;
  const hz = SR / per[i];
  const at = back ? b - t : a + t;
  rows.push(`${at.toFixed(2)}s ${hz.toFixed(1)}Hz ${Math.round(hz * Number(kArg))}rpm c${track.conf[i].toFixed(2)}`);
}
console.log(rows.join(' | '));
