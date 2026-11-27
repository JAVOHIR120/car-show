// Small offline DSP kit for turning field recordings of engines into game-ready parts:
// seamless rpm loops (pitch-flattened, cycle-aligned, cross-faded), one-shots and horn parts.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

export const SR = 48000;

/** Decode [from, to] seconds of a file to float channels at 48 kHz. */
export function decode(file, from = 0, to = 0, channels = 2) {
  const args = ['-hide_banner', '-loglevel', 'error', '-threads', '2'];
  if (from > 0) args.push('-ss', String(from));
  if (to > 0) args.push('-to', String(to));
  args.push('-i', file, '-ac', String(channels), '-ar', String(SR), '-f', 'f32le', '-');
  const res = spawnSync('ffmpeg', args, { maxBuffer: 1 << 30 });
  if (res.status !== 0) throw new Error(res.stderr.toString());
  const all = new Float32Array(res.stdout.buffer, res.stdout.byteOffset, res.stdout.byteLength / 4);
  const n = Math.floor(all.length / channels);
  const out = Array.from({ length: channels }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < channels; c++) out[c][i] = all[i * channels + c];
  return out;
}

export const mono = (chs) => {
  if (chs.length === 1) return chs[0];
  const out = new Float32Array(chs[0].length);
  for (let i = 0; i < out.length; i++) out[i] = 0.5 * (chs[0][i] + chs[1][i]);
  return out;
};

export const rmsDb = (x, a = 0, b = x.length) => {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return 10 * Math.log10(s / Math.max(b - a, 1) + 1e-12);
};

export const peak = (chs) => {
  let p = 0;
  for (const c of chs) for (let i = 0; i < c.length; i++) p = Math.max(p, Math.abs(c[i]));
  return p;
};

export const gain = (chs, g) => chs.map((c) => c.map((v) => v * g));
export const slice = (chs, a, b) => chs.map((c) => c.slice(a, b));

/** One-pole band-pass (high-pass then low-pass) used only for period tracking. */
function bandLimit(x, lo, hi) {
  const out = new Float32Array(x.length);
  const aL = Math.exp((-2 * Math.PI * hi) / SR);
  const aH = Math.exp((-2 * Math.PI * lo) / SR);
  let lp = 0;
  let hpPrevIn = 0;
  let hp = 0;
  for (let i = 0; i < x.length; i++) {
    hp = aH * (hp + x[i] - hpPrevIn);
    hpPrevIn = x[i];
    lp = (1 - aL) * hp + aL * lp;
    out[i] = lp;
  }
  // second pass of the low-pass for a steeper slope
  lp = 0;
  for (let i = 0; i < out.length; i++) {
    lp = (1 - aL) * out[i] + aL * lp;
    out[i] = lp;
  }
  return out;
}

/** In-place iterative radix-2 FFT; returns the magnitude spectrum (n / 2 bins). */
function fftMagnitude(re) {
  const n = re.length;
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

/**
 * Track the firing frequency with a harmonic comb in the spectrum.
 * An engine puts energy on every half order, and which order is loudest changes with the revs
 * (exhaust resonances), so a time-domain period tracker locks onto the wrong line. The comb
 * scores a candidate firing frequency by the energy at all multiples of f / sub at once.
 * @returns {{t:Float64Array, period:Float64Array, conf:Float64Array}} same shape as trackPeriod
 */
export function trackComb(x, expectedHz, { tol = 0.08, sub = 4, hop = 0.01, maxHz = 3200 } = {}) {
  // About 16 firing periods per frame, as a power of two.
  let N = 2048;
  while (N < (16 * SR) / expectedHz && N < 16384) N <<= 1;
  const pad = 4; // zero padding refines the bin grid
  const M = N * pad;
  const hann = new Float64Array(N);
  for (let i = 0; i < N; i++) hann[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const binHz = SR / M;
  const hopN = Math.round(hop * SR);
  const ts = [];
  const ps = [];
  const cs = [];
  let est = expectedHz;
  const frame = new Float64Array(M);
  for (let c = N / 2; c + N / 2 <= x.length; c += hopN) {
    frame.fill(0);
    const a = c - N / 2;
    for (let i = 0; i < N; i++) frame[i] = x[a + i] * hann[i];
    const mag = fftMagnitude(frame);
    const at = (hz) => {
      const p = hz / binHz;
      const i = Math.floor(p);
      return i + 1 < mag.length ? mag[i] + (mag[i + 1] - mag[i]) * (p - i) : 0;
    };
    let total = 0;
    const top = Math.min(Math.floor(maxHz / binHz), mag.length - 1);
    for (let i = Math.floor(20 / binHz); i < top; i++) total += mag[i];
    const meanMag = total / Math.max(top - Math.floor(20 / binHz), 1);

    let best = -1;
    let bestHz = est;
    const lo = est * (1 - tol);
    const hi = est * (1 + tol);
    for (let f = lo; f <= hi; f *= 1.0008) {
      const base = f / sub;
      let score = 0;
      let n = 0;
      for (let k = 1; k * base < maxHz; k++) {
        // Firing harmonics count double: they exist on every engine.
        score += at(k * base) * (k % sub === 0 ? 2 : 1);
        n += k % sub === 0 ? 2 : 1;
      }
      score /= n;
      if (score > best) {
        best = score;
        bestHz = f;
      }
    }
    est = est * 0.5 + bestHz * 0.5;
    ts.push(c);
    ps.push(SR / bestHz);
    cs.push(Math.min(best / (meanMag * 6 + 1e-12), 1));
  }
  return { t: Float64Array.from(ts), period: Float64Array.from(ps), conf: Float64Array.from(cs) };
}

/**
 * Track the period (in samples) of a quasi-periodic signal around an expected frequency.
 * Normalised autocorrelation, searched within +-tol of the running estimate, hop 10 ms.
 * @returns {{t:Float64Array, period:Float64Array, conf:Float64Array}} t in samples (window centres)
 */
export function trackPeriod(x, expectedHz, { tol = 0.1, periods = 6, hop = 0.01 } = {}) {
  const y = bandLimit(x, expectedHz * 0.45, expectedHz * 6);
  const hopN = Math.round(hop * SR);
  let est = SR / expectedHz;
  const ts = [];
  const ps = [];
  const cs = [];
  const half = Math.ceil((periods * est * (1 + tol)) / 2) + Math.ceil(est * (1 + tol));
  for (let c = half; c < y.length - half; c += hopN) {
    const win = Math.round(periods * est);
    const a = c - Math.floor(win / 2);
    const lagLo = Math.max(8, Math.floor(est * (1 - tol)));
    const lagHi = Math.ceil(est * (1 + tol));
    let best = -2;
    let bestLag = est;
    let prev = 0;
    let cur = 0;
    const scores = new Float64Array(lagHi - lagLo + 3);
    for (let lag = lagLo - 1; lag <= lagHi + 1; lag++) {
      let num = 0;
      let e0 = 0;
      let e1 = 0;
      for (let i = 0; i < win; i++) {
        const u = y[a + i];
        const v = y[a + i + lag] ?? 0;
        num += u * v;
        e0 += u * u;
        e1 += v * v;
      }
      scores[lag - lagLo + 1] = num / Math.sqrt(e0 * e1 + 1e-20);
    }
    for (let k = 1; k < scores.length - 1; k++) {
      if (scores[k] > best) {
        best = scores[k];
        prev = scores[k - 1];
        cur = scores[k + 1];
        const d = (0.5 * (prev - cur)) / (prev - 2 * scores[k] + cur || 1e-9);
        bestLag = lagLo - 1 + k + Math.max(-0.5, Math.min(0.5, d));
      }
    }
    // Follow slowly so one bad window cannot drag the estimate away.
    est = est * 0.6 + bestLag * 0.4;
    ts.push(c);
    ps.push(bestLag);
    cs.push(best);
  }
  return { t: Float64Array.from(ts), period: Float64Array.from(ps), conf: Float64Array.from(cs) };
}

/** Median smoothing of a track (kills single outliers). */
export function median(values, radius = 3) {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const w = Array.from(values.slice(Math.max(0, i - radius), i + radius + 1)).sort((a, b) => a - b);
    out[i] = w[w.length >> 1];
  }
  return out;
}

function hermite(c, pos) {
  const i = Math.floor(pos);
  const f = pos - i;
  const xm1 = c[i - 1] ?? c[i] ?? 0;
  const x0 = c[i] ?? 0;
  const x1 = c[i + 1] ?? x0;
  const x2 = c[i + 2] ?? x1;
  const a = (3 * (x0 - x1) - xm1 + x2) / 2;
  const b = 2 * x1 + xm1 - (5 * x0 + x2) / 2;
  const d = (x1 - xm1) / 2;
  return ((a * f + b) * f + d) * f + x0;
}

/**
 * Remove pitch drift: resample so the tracked period becomes constant.
 * @returns {{chs: Float32Array[], period: number}} flattened audio and its constant period (samples)
 */
export function flatten(chs, track, targetPeriod) {
  const n = chs[0].length;
  const per = median(track.period, 4);
  const target = targetPeriod ?? per.reduce((s, v) => s + v, 0) / per.length;
  // Period at every input sample (linear interpolation of the track, held at the ends).
  const periodAt = (i) => {
    if (i <= track.t[0]) return per[0];
    const last = track.t.length - 1;
    if (i >= track.t[last]) return per[last];
    const k = (i - track.t[0]) / (track.t[1] - track.t[0]);
    const k0 = Math.floor(k);
    return per[k0] + (per[Math.min(k0 + 1, last)] - per[k0]) * (k - k0);
  };
  // Walk the input with a step proportional to the local period: one output sample covers
  // period/target input samples, so every cycle ends up exactly `target` samples long.
  const positions = [];
  let pos = 0;
  while (pos < n - 2) {
    positions.push(pos);
    pos += periodAt(pos) / target;
  }
  const out = chs.map((c) => {
    const o = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i++) o[i] = hermite(c, positions[i]);
    return o;
  });
  return { chs: out, period: target };
}

/**
 * Cut a seamless loop out of flattened audio.
 * The loop is a whole number of engine cycles long, its end is cross-faded into its start
 * (signals are phase aligned, so a raised-cosine amplitude fade keeps the level steady).
 * The returned buffer is the loop repeated with a lead-in and a tail, so loop points sit inside
 * continuous audio and survive codec padding.
 */
export function makeLoop(chs, period, { cyclePeriods, start = 0, seconds = 1.0, fade = 0.12, pad = 0.06 }) {
  const cycle = period * cyclePeriods; // one full engine cycle (all cylinders), in samples
  const cycles = Math.max(2, Math.round((seconds * SR) / cycle));
  const L = Math.round(cycles * cycle);
  const X = Math.min(Math.round(fade * SR), Math.floor(L / 3));
  const a = Math.round(start * SR);
  if (a + L + X > chs[0].length) throw new Error(`loop needs ${(L + X) / SR}s, only ${(chs[0].length - a) / SR}s available`);
  const P = Math.round(pad * SR);
  const loops = chs.map((c) => {
    const loop = new Float32Array(L);
    for (let i = 0; i < L; i++) loop[i] = c[a + i];
    // The first X samples become a blend of "what follows the end" and the start.
    for (let i = 0; i < X; i++) {
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / X); // 0 -> 1
      loop[i] = c[a + L + i] * (1 - w) + c[a + i] * w;
    }
    const out = new Float32Array(P + L + P);
    for (let i = 0; i < out.length; i++) out[i] = loop[(((i - P) % L) + L) % L];
    return out;
  });
  return { chs: loops, loopStart: P / SR, loopEnd: (P + L) / SR, length: L / SR, cycles };
}

/** Fade the edges of a one-shot (seconds). */
export function fadeEdges(chs, fadeIn = 0.005, fadeOut = 0.05) {
  const n = chs[0].length;
  const a = Math.round(fadeIn * SR);
  const b = Math.round(fadeOut * SR);
  return chs.map((c) => {
    const o = Float32Array.from(c);
    for (let i = 0; i < a && i < n; i++) o[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / a);
    for (let i = 0; i < b && i < n; i++) o[n - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / b);
    return o;
  });
}

function wavBuffer(chs) {
  const n = chs[0].length;
  const ch = chs.length;
  const buf = Buffer.alloc(44 + n * ch * 3);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * ch * 3, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * ch * 3, 28);
  buf.writeUInt16LE(ch * 3, 32);
  buf.writeUInt16LE(24, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * ch * 3, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, chs[c][i]));
      buf.writeIntLE(Math.round(v * 8388607), o, 3);
      o += 3;
    }
  }
  return buf;
}

/** Write channels as MP3 (V2, about 190 kbps) through a temporary WAV. */
export function writeMp3(file, chs) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp.wav`;
  writeFileSync(tmp, wavBuffer(chs));
  const res = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-i', tmp, '-c:a', 'libmp3lame', '-q:a', '2', file]);
  rmSync(tmp);
  if (res.status !== 0) throw new Error(res.stderr.toString());
}

export function writeWav(file, chs) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, wavBuffer(chs));
}
