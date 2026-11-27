// Engine recording analysis: loudness and spectral peaks over time, to find start, idle,
// steady-rpm plateaus and shutdown, and to measure the firing frequency of each plateau.
//
// usage: node tools/audio/analyze.mjs <file.wav> [--from 0] [--to end] [--step 1] [--fmax 700] [--peaks 5]
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const file = args[0];
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : def;
};
const from = opt('from', 0);
const to = opt('to', 0);
const step = opt('step', 1);
const fmax = opt('fmax', 700);
const nPeaks = opt('peaks', 5);

const SR = 4000;
const N = 4096; // ~1 s window: 0.98 Hz bins, fine enough for steady plateaus

const ff = ['-hide_banner', '-loglevel', 'error', '-threads', '2'];
if (from > 0) ff.push('-ss', String(from));
if (to > 0) ff.push('-to', String(to));
ff.push('-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-');
const res = spawnSync('ffmpeg', ff, { maxBuffer: 1 << 30 });
if (res.status !== 0) {
  console.error(res.stderr.toString());
  process.exit(1);
}
const pcm = new Float32Array(res.stdout.buffer, res.stdout.byteOffset, res.stdout.byteLength / 4);

// Iterative radix-2 FFT (magnitude only).
function fftMag(input) {
  const n = input.length;
  const re = Float64Array.from(input);
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const t = re[i];
      re[i] = re[j];
      re[j] = t;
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
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

const hann = new Float64Array(N);
for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
const binHz = SR / N;
const frame = new Float64Array(N);

console.log(`# ${file}  ${(pcm.length / SR).toFixed(1)} s analysed (from ${from})  bin ${binHz.toFixed(2)} Hz`);
console.log('#  time   rms dB   peaks Hz (strongest first, relative dB)');
for (let t = 0; t * SR + N <= pcm.length; t += step) {
  const o = Math.round(t * SR);
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const v = pcm[o + i];
    sum += v * v;
    frame[i] = v * hann[i];
  }
  const rms = 10 * Math.log10(sum / N + 1e-12);
  const mag = fftMag(frame);
  const lo = Math.ceil(18 / binHz);
  const hi = Math.floor(fmax / binHz);
  const peaks = [];
  for (let i = lo + 1; i < hi - 1; i++) {
    if (mag[i] > mag[i - 1] && mag[i] >= mag[i + 1]) {
      // Parabolic interpolation of the peak position.
      const a = Math.log(mag[i - 1] + 1e-12);
      const b = Math.log(mag[i] + 1e-12);
      const c = Math.log(mag[i + 1] + 1e-12);
      const d = (0.5 * (a - c)) / (a - 2 * b + c);
      peaks.push({ f: (i + d) * binHz, m: mag[i] });
    }
  }
  peaks.sort((x, y) => y.m - x.m);
  const top = peaks.slice(0, nPeaks);
  const ref = top[0]?.m ?? 1;
  const list = top.map((p) => `${p.f.toFixed(1)}(${(20 * Math.log10(p.m / ref)).toFixed(0)})`).join('  ');
  console.log(`${(from + t).toFixed(1).padStart(7)}  ${rms.toFixed(1).padStart(6)}   ${list}`);
}
