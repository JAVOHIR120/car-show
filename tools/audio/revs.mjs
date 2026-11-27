// Rev trace of a whole take, with no starting guess: for every frame find the spacing L of the
// engine's harmonic comb, then rpm = L * rpmPerComb.
//
// Scoring a candidate spacing c: mean log-level ON its lines (k * c) minus mean log-level at the
// midpoints ((k + 0.5) * c). The true spacing has full lines and empty midpoints. Half of it has
// every other line empty (low first term); double of it has real lines on its midpoints (high
// second term). So neither octave wins.
//
// rpmPerComb must come from physics, not from the picture: see recipes/bmw-m4.mjs.
// usage: node tools/audio/revs.mjs <file> <from> <to> [step=0.25] [rpmPerComb=40] [lo=15] [hi=200]
import { decode, mono, SR } from './lib.mjs';

const [file, fromArg, toArg, stepArg = '0.25', perArg = '40', loArg = '15', hiArg = '200'] = process.argv.slice(2);
const from = Number(fromArg);
const to = Number(toArg);
const step = Number(stepArg);
const lo = Number(loArg);
const hi = Number(hiArg);
const DS = 12; // 48 kHz -> 4 kHz: the comb lives below 1.5 kHz
const sr = SR / DS;
const full = mono(decode(file, from, to, 1));
// box low-pass + decimate (good enough for a trace)
const x = new Float64Array(Math.floor(full.length / DS));
for (let i = 0; i < x.length; i++) {
  let s = 0;
  for (let j = 0; j < DS; j++) s += full[i * DS + j];
  x[i] = s / DS;
}
const W = Math.round(0.2 * sr); // 0.2 s frames: short enough to sit inside one gear
const N = 8192; // zero padded: 0.49 Hz bins
const fmax = 1100;
const rows = [];
for (let c = W / 2; c + W / 2 < x.length; c += Math.round(step * sr)) {
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let energy = 0;
  for (let i = 0; i < W; i++) {
    const v = x[c - W / 2 + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (W - 1)));
    re[i] = v;
    energy += v * v;
  }
  fft(re, im);
  const mag = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) mag[i] = Math.log(Math.hypot(re[i], im[i]) + 1e-9);
  const binHz = sr / N;
  const at = (hz) => {
    const p = hz / binHz;
    const i = Math.floor(p);
    // a line may sit a little off the grid while the revs move: take the best of the neighbourhood
    let m = -Infinity;
    for (let d = -2; d <= 3; d++) if (mag[i + d] > m) m = mag[i + d];
    return m;
  };
  const cands = [];
  let best = -Infinity;
  for (let L = lo; L <= hi; L *= 1.004) {
    let on = 0;
    let off = 0;
    let n = 0;
    for (let k = 1; k * L < fmax && k <= 40; k++) {
      on += at(k * L);
      off += at((k + 0.5) * L);
      n++;
    }
    if (n < 4) continue;
    const score = (on - off) / n;
    cands.push([L, score]);
    if (score > best) best = score;
  }
  // A multiple of the true spacing can score as well as the spacing itself (its lines are real
  // and its midpoints may miss the comb): take the smallest spacing that is nearly as good.
  let bestL = 0;
  for (const [L, score] of cands) {
    if (score >= 0.8 * best) {
      bestL = L;
      // refine to the local maximum just above
      let top = score;
      for (const [L2, s2] of cands) {
        if (L2 >= L && L2 <= L * 1.06 && s2 > top) {
          top = s2;
          bestL = L2;
        }
      }
      break;
    }
  }
  rows.push({ t: from + c / sr, L: bestL, score: best, db: 10 * Math.log10(energy / W + 1e-12) });
}
// median of 3 against single-frame slips
const out = rows.map((r, i) => {
  const w = [rows[Math.max(0, i - 1)].L, r.L, rows[Math.min(rows.length - 1, i + 1)].L].sort((a, b) => a - b);
  return { ...r, L: w[1] };
});
const per = Number(perArg);
console.log(
  out
    .map((r) => `${r.t.toFixed(2).padStart(7)}s  L ${r.L.toFixed(1).padStart(6)} Hz  ${String(Math.round(r.L * per)).padStart(5)} rpm  score ${r.score.toFixed(2)}  ${r.db.toFixed(0)} dB`)
    .join('\n'),
);

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci;
        const xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}
