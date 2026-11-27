// Find exhaust pops in a take: short broadband cracks that stand out of the engine's own sound.
// The engine's harmonics live below about 1 kHz, a pop reaches far above, so the search runs on
// the band above 1.5 kHz: frame energy against its own running median.
// usage: node tools/audio/pops.mjs <file> <from> <to> [minExcessDb=14] [show=30]
import { decode, mono, SR } from './lib.mjs';

/** Second-order Butterworth high-pass. */
export function highPass(x, hz) {
  const w = Math.tan((Math.PI * hz) / SR);
  const n = 1 / (1 + Math.SQRT2 * w + w * w);
  const b0 = n;
  const b1 = -2 * n;
  const b2 = n;
  const a1 = 2 * (w * w - 1) * n;
  const a2 = (1 - Math.SQRT2 * w + w * w) * n;
  const y = new Float32Array(x.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/**
 * @returns {{t:number, excess:number, hfDb:number, fullDb:number, width:number, stepHf:number,
 *   stepFull:number}[]} candidates in the mono signal x: time (s), how far above the running
 *   median (dB), peak levels, width (ms), and how far the level a fifth of a second later sits
 *   above the level before (dB, band above 1.5 kHz and full band). A pop is a transient: the
 *   level comes back. The start of a rev also jumps out of the running median, but it stays up
 *   (see isRevOnset). "Later" is the quiet fifth of the frames 120 to 250 ms on, not their
 *   median: after the first pop of a burst the level is up half the time, but it still falls
 *   back between the pops, and after the start of a rev it never does.
 */
export function findPops(x, { minExcess = 14, gap = 0.04 } = {}) {
  const hf = highPass(x, 1500);
  const hop = Math.round(0.002 * SR);
  const frames = Math.floor(x.length / hop);
  const e = new Float32Array(frames);
  const eFull = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0;
    let sFull = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) {
      s += hf[i] * hf[i];
      sFull += x[i] * x[i];
    }
    e[f] = 10 * Math.log10(s / hop + 1e-14);
    eFull[f] = 10 * Math.log10(sFull / hop + 1e-14);
  }
  const rankOf = (arr, a, b, share) => {
    const w = Array.from(arr.subarray(Math.max(0, a), Math.min(frames, b))).sort((p, q) => p - q);
    return w.length ? w[Math.floor((w.length - 1) * share)] : 0;
  };
  // the quiet fifth 120 to 250 ms after, against the median 120 to 12 ms before
  const step = (arr, f) => rankOf(arr, f + 60, f + 125, 0.2) - rankOf(arr, f - 60, f - 6, 0.5);
  // running median over 0.4 s
  const R = 100;
  const base = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const w = Array.from(e.subarray(Math.max(0, f - R), Math.min(frames, f + R + 1))).sort((a, b) => a - b);
    base[f] = w[w.length >> 1];
  }
  const out = [];
  const minGap = Math.round(gap / 0.002);
  for (let f = 2; f < frames - 2; f++) {
    const ex = e[f] - base[f];
    if (ex < minExcess) continue;
    let isMax = true;
    for (let k = Math.max(0, f - minGap); k <= Math.min(frames - 1, f + minGap); k++) if (e[k] > e[f]) isMax = false;
    if (!isMax) continue;
    let a = f;
    let b = f;
    while (a > 0 && e[a - 1] - base[f] > 6) a--;
    while (b < frames - 1 && e[b + 1] - base[f] > 6) b++;
    const c = f * hop;
    let pk = 0;
    for (let i = Math.max(0, c - 960); i < Math.min(x.length, c + 960); i++) pk = Math.max(pk, Math.abs(x[i]));
    out.push({
      t: c / SR,
      excess: ex,
      hfDb: e[f],
      fullDb: 20 * Math.log10(pk + 1e-9),
      width: (b - a + 1) * 2,
      stepHf: step(e, f),
      stepFull: step(eFull, f),
    });
  }
  return out;
}

/**
 * True when a candidate is the start of a rev and not a pop: the level stays up afterwards.
 * (Found the hard way: two of the M4's "pops" were slices of a throttle blip, played as bangs.)
 */
export const isRevOnset = (p) => p.stepHf > 6;

/**
 * Where a crack really starts. The finder reports its loudest 2 ms; the crack may begin up to
 * 15 ms earlier. Looks back in 1 ms steps for the first one 8 dB over the level before.
 * @param {Float32Array} x mono signal
 * @param {number} t the finder's time (s)
 * @returns {number} sample index, 2 ms ahead of the onset
 */
export function refineOnset(x, t) {
  const c = Math.round(t * SR);
  const f1 = Math.round(0.001 * SR);
  const a = Math.max(0, c - 80 * f1);
  const hf = highPass(x.subarray(a, Math.min(x.length, c + 20 * f1)), 1500);
  const at = (i) => {
    let s = 0;
    for (let k = i - a; k < i - a + f1; k++) s += (hf[k] ?? 0) * (hf[k] ?? 0);
    return 10 * Math.log10(s / f1 + 1e-14);
  };
  let pkAt = c;
  let pk = -999;
  for (let i = c - 2 * f1; i < c + 6 * f1; i += f1) {
    const v = at(i);
    if (v > pk) [pk, pkAt] = [v, i];
  }
  const before = [];
  for (let i = pkAt - 60 * f1; i < pkAt - 20 * f1; i += f1) if (i >= a + 20 * f1) before.push(at(i));
  before.sort((p, q) => p - q);
  const base = before.length ? before[before.length >> 1] : pk - 20;
  let on = pkAt;
  for (let i = pkAt; i > pkAt - 15 * f1 && i > a + 20 * f1; i -= f1) if (at(i) > base + 8) on = i;
  return Math.max(0, on - 2 * f1);
}

/**
 * Cut a sample where its own level has fallen for good (5 ms RMS under `floorDb` of its peak),
 * with a short fade: what would linger after that is the engine the subtraction left in.
 */
export function trimTail(chs, floorDb = -24, fadeMs = 12) {
  const n = chs[0].length;
  const w = Math.round(0.005 * SR);
  const env = [];
  for (let i = 0; i + w <= n; i += w) {
    let s = 0;
    for (const c of chs) for (let k = i; k < i + w; k++) s += c[k] * c[k];
    env.push(10 * Math.log10(s / (w * chs.length) + 1e-14));
  }
  const top = Math.max(...env);
  let last = 0;
  for (let i = 0; i < env.length; i++) if (env[i] >= top + floorDb) last = i;
  const fade = Math.round((fadeMs / 1000) * SR);
  const end = Math.min(n, (last + 1) * w + fade);
  return chs.map((c) => {
    const o = c.slice(0, end);
    for (let i = 0; i < fade && i < o.length; i++) o[o.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fade);
    return o;
  });
}

if (process.argv[1] && process.argv[1].endsWith('pops.mjs')) {
  const [file, fromArg, toArg, minArg = '14', showArg = '30'] = process.argv.slice(2);
  const from = Number(fromArg);
  const x = mono(decode(file, from, Number(toArg), 1));
  const pops = findPops(x, { minExcess: Number(minArg) });
  const top = [...pops].sort((p, q) => q.excess - p.excess).slice(0, Number(showArg)).sort((p, q) => p.t - q.t);
  console.log(`${pops.length} pops in ${(x.length / SR).toFixed(0)} s (>= ${minArg} dB over the running median above 1.5 kHz)`);
  console.log(top.map((p) => `${(from + p.t).toFixed(2)}s +${p.excess.toFixed(0)}dB pk${p.fullDb.toFixed(0)} ${p.width}ms`).join(' | '));
}

/**
 * Quality of one pop as a sample: how far it stands above the engine around it in the full
 * band, whether the recorder clipped on it, and how long it rings before the next one.
 */
export function describePop(x, pops, i) {
  const p = pops[i];
  const c = Math.round(p.t * SR);
  const on = Math.max(0, c - Math.round(0.006 * SR)); // the crack starts a few ms before its peak frame
  const rms = (a, b) => {
    let s = 0;
    for (let k = Math.max(0, a); k < Math.min(x.length, b); k++) s += x[k] * x[k];
    return 10 * Math.log10(s / Math.max(b - a, 1) + 1e-12);
  };
  const pre = rms(on - Math.round(0.035 * SR), on - Math.round(0.004 * SR));
  const body = rms(on, on + Math.round(0.025 * SR));
  let clipped = 0;
  let pk = 0;
  for (let k = on; k < Math.min(x.length, on + Math.round(0.06 * SR)); k++) pk = Math.max(pk, Math.abs(x[k]));
  for (let k = on; k < Math.min(x.length, on + Math.round(0.06 * SR)); k++) if (Math.abs(x[k]) >= 0.985 && pk >= 0.985) clipped++;
  const next = i + 1 < pops.length ? pops[i + 1].t - p.t : 9;
  const prev = i > 0 ? p.t - pops[i - 1].t : 9;
  return { t: p.t, snr: body - pre, bodyDb: body, peakDb: 20 * Math.log10(pk + 1e-9), clipped, next, prev, width: p.width };
}

if (process.argv[1] && process.argv[1].endsWith('pops.mjs') && process.argv.includes('--pick')) {
  const [file, fromArg, toArg, minArg = '12'] = process.argv.slice(2);
  const from = Number(fromArg);
  const x = mono(decode(file, from, Number(toArg), 1));
  const pops = findPops(x, { minExcess: Number(minArg) });
  const good = pops
    .map((_, i) => describePop(x, pops, i))
    .filter((d) => d.clipped === 0 && d.snr >= 12 && d.prev >= 0.05)
    .sort((a, b) => b.snr - a.snr)
    .slice(0, 18)
    .sort((a, b) => a.t - b.t);
  console.log(`PICK: ${good.length} clean candidates of ${pops.length}`);
  console.log(good.map((d) => `${(from + d.t).toFixed(3)}s snr${d.snr.toFixed(0)} rms${d.bodyDb.toFixed(0)} pk${d.peakDb.toFixed(0)} next${Math.min(d.next, 9).toFixed(2)}`).join(' | '));
}

// ---------------------------------------------------------------------------------------------
// Lifting a pop out of the engine sound around it.
// A pop sits on top of a loud, tonal engine; the player already has that engine in its loops, so
// the sample must hold only what the pop ADDS. Spectral subtraction: the spectrum just before the
// crack is the background, and in every frequency bin only the part above it is kept (phase
// untouched). What comes out is the recorded crack, nothing synthetic, with the engine removed.

function fft(re, im, inverse = false) {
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
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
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
  if (inverse) for (let i = 0; i < n; i++) {
    re[i] /= n;
    im[i] /= n;
  }
}

/**
 * @param {Float32Array[]} chs channels of a stretch that holds the pop
 * @param {number} on sample index where the crack starts
 * @param {number} len samples to keep after the onset
 * @param {{over?: number, widen?: number}} [how] over: how many times the background is taken
 *   off (more for a crack on a loud engine); widen: bins each background line is spread over
 *   (more when the revs are moving fast)
 * @returns {Float32Array[]} the pop alone, faded at both ends
 */
export function extractPop(chs, on, len, { over = 1.6, widen = 2 } = {}) {
  const N = 1024;
  const H = 256;
  const lead = Math.round(0.14 * SR);
  const a = Math.max(0, on - lead);
  const b = Math.min(chs[0].length, on + len + Math.round(0.05 * SR));
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const out = chs.map((c) => {
    const x = c.subarray(a, b);
    const frames = Math.max(1, Math.floor((x.length - N) / H) + 1);
    const res = [];
    const ims = [];
    for (let f = 0; f < frames; f++) {
      const re = new Float64Array(N);
      const im = new Float64Array(N);
      for (let i = 0; i < N; i++) re[i] = (x[f * H + i] ?? 0) * win[i];
      fft(re, im);
      res.push(re);
      ims.push(im);
    }
    // Background: the median magnitude of the frames that end before the crack.
    const lastBg = Math.floor((on - a - Math.round(0.004 * SR) - N) / H);
    const bgFrames = [];
    for (let f = Math.max(0, lastBg - 7); f <= lastBg; f++) bgFrames.push(f);
    const bg = new Float64Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) {
      const m = bgFrames.map((f) => Math.hypot(res[f][k], ims[f][k])).sort((p, q) => p - q);
      bg[k] = m[m.length >> 1] ?? 0;
    }
    // The tones move a little while the revs fall: widen every background line by two bins.
    const wide = new Float64Array(N / 2 + 1);
    for (let k = 0; k <= N / 2; k++) {
      let m = 0;
      for (let d = -widen; d <= widen; d++) m = Math.max(m, bg[Math.min(N / 2, Math.max(0, k + d))]);
      wide[k] = m;
    }
    const y = new Float64Array(x.length + N);
    const norm = new Float64Array(x.length + N);
    for (let f = 0; f < frames; f++) {
      const re = res[f];
      const im = ims[f];
      for (let k = 0; k <= N / 2; k++) {
        const mag = Math.hypot(re[k], im[k]) + 1e-12;
        const g = Math.sqrt(Math.max(0, 1 - Math.pow((over * wide[k]) / mag, 2)));
        re[k] *= g;
        im[k] *= g;
        if (k > 0 && k < N / 2) {
          re[N - k] *= g;
          im[N - k] *= g;
        }
      }
      fft(re, im, true);
      for (let i = 0; i < N; i++) {
        y[f * H + i] += re[i] * win[i];
        norm[f * H + i] += win[i] * win[i];
      }
    }
    const pre = Math.round(0.003 * SR);
    const start = on - a - pre;
    const o = new Float32Array(pre + len);
    for (let i = 0; i < o.length; i++) o[i] = y[start + i] / Math.max(norm[start + i], 1e-6);
    const fin = Math.round(0.002 * SR);
    const fout = Math.max(Math.round(0.02 * SR), Math.round(len * 0.35));
    for (let i = 0; i < fin; i++) o[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fin);
    for (let i = 0; i < fout; i++) o[o.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fout);
    return o;
  });
  return out;
}

/** True when the recorder ran out of range on this pop (a run of samples at full scale). */
export function isClipped(chs, on, len) {
  for (const c of chs) {
    let run = 0;
    for (let i = on; i < Math.min(c.length, on + len); i++) {
      run = Math.abs(c[i]) >= 0.985 ? run + 1 : 0;
      if (run >= 3) return true;
    }
  }
  return false;
}
