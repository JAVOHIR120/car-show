// Print the strongest spectral lines in a short window, as multiples of the lowest strong one.
// A four-stroke engine only has lines on half engine orders, and this inline six (two exhaust
// banks) is strongest on multiples of firing / 2, so the pattern tells which line is the firing
// frequency. Short windows matter: a long one straddles gear shifts and invents lines.
// usage: node tools/audio/lines.mjs <file> <centre seconds> [window=0.25] [fmax=900] [peaks=10]
import { decode, mono, SR } from './lib.mjs';

const [file, tArg, winArg = '0.25', fmaxArg = '900', peaksArg = '10'] = process.argv.slice(2);
const centre = Number(tArg);
const win = Number(winArg);
const x = mono(decode(file, Math.max(0, centre - win / 2), centre + win / 2, 1));
const N = 1 << Math.ceil(Math.log2(x.length * 8)); // zero padded for a fine bin grid
const re = new Float64Array(N);
const im = new Float64Array(N);
for (let i = 0; i < x.length; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)));
// plain DFT on the bins we need (the band is narrow, so this is fast enough)
const binHz = SR / N;
const top = Math.floor(Number(fmaxArg) / binHz);
const mag = new Float64Array(top + 1);
for (let k = Math.floor(25 / binHz); k <= top; k++) {
  let a = 0;
  let b = 0;
  const w = (2 * Math.PI * k) / N;
  for (let i = 0; i < x.length; i++) {
    a += re[i] * Math.cos(w * i);
    b -= re[i] * Math.sin(w * i);
  }
  mag[k] = Math.hypot(a, b);
}
void im;
const peaks = [];
for (let k = 2; k < top; k++) if (mag[k] > mag[k - 1] && mag[k] >= mag[k + 1]) peaks.push([k * binHz, mag[k]]);
peaks.sort((p, q) => q[1] - p[1]);
const best = peaks.slice(0, Number(peaksArg));
const ref = best[0][1];
const strong = best.filter((p) => p[1] > ref * 0.25).map((p) => p[0]);
const base = Math.min(...strong);
console.log(
  `${centre.toFixed(2)} s  base ${base.toFixed(1)} Hz | ` +
    best
      .sort((p, q) => p[0] - q[0])
      .map((p) => `${p[0].toFixed(0)}(${(p[0] / base).toFixed(2)}x ${(20 * Math.log10(p[1] / ref)).toFixed(0)}dB)`)
      .join(' '),
);
