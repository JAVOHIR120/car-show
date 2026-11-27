// Audit the pop samples of a built set: is each one a crack, or something that only got past the
// finder (a click, a slice of engine tone, the tail of the pop before it)?
// usage: node tools/audio/pop-audit.mjs <set> [<set> ...]
//   peak      highest sample (the file as stored)
//   crest     peak over the RMS of the loudest 25 ms, dB: a crack is 8 to 16, a lone click far more
//   t50, t90  ms until half and nine tenths of the energy have passed (from the first sample)
//   spike     share of the energy inside the loudest 1 ms: near 1 is a click, not a crack
//   flat      spectral flatness 300 Hz to 8 kHz over the loudest 40 ms: noise near 0.3+, tones near 0
//   line      strongest spectral line over the median of its band, dB: tones (engine left in) stand out
//   low/mid/high  share of the energy below 300 Hz, 300 Hz to 1.5 kHz, above 1.5 kHz
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode, mono, SR } from './lib.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

function fftMag(x) {
  let n = 1;
  while (n < x.length) n <<= 1;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < x.length; i++) re[i] = x[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (x.length - 1)));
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
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const a = i + k;
        const b = a + len / 2;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = re[i] * re[i] + im[i] * im[i];
  return { mag, binHz: SR / n };
}

export function auditPop(x) {
  let pk = 0;
  let total = 0;
  for (let i = 0; i < x.length; i++) {
    pk = Math.max(pk, Math.abs(x[i]));
    total += x[i] * x[i];
  }
  const win = (ms) => Math.round((ms / 1000) * SR);
  const loudest = (len) => {
    let best = 0;
    let at = 0;
    let acc = 0;
    for (let i = 0; i < x.length; i++) {
      acc += x[i] * x[i];
      if (i >= len) acc -= x[i - len] * x[i - len];
      if (acc > best) {
        best = acc;
        at = Math.max(0, i - len + 1);
      }
    }
    return { energy: best, at };
  };
  const body = loudest(win(25));
  const one = loudest(win(1));
  let acc = 0;
  let t50 = 0;
  let t90 = 0;
  for (let i = 0; i < x.length; i++) {
    acc += x[i] * x[i];
    if (!t50 && acc >= total * 0.5) t50 = i;
    if (!t90 && acc >= total * 0.9) t90 = i;
  }
  const w40 = loudest(win(40));
  const { mag, binHz } = fftMag(x.subarray(w40.at, Math.min(x.length, w40.at + win(40))));
  const band = (lo, hi) => {
    let s = 0;
    for (let i = Math.round(lo / binHz); i < Math.min(mag.length, Math.round(hi / binHz)); i++) s += mag[i];
    return s;
  };
  const all = band(20, 20000) || 1;
  const a = Math.round(300 / binHz);
  const b = Math.round(8000 / binHz);
  let logSum = 0;
  let sum = 0;
  const vals = [];
  for (let i = a; i < b; i++) {
    logSum += Math.log(mag[i] + 1e-20);
    sum += mag[i];
    vals.push(mag[i]);
  }
  vals.sort((p, q) => p - q);
  const med = vals[vals.length >> 1] || 1e-20;
  return {
    ms: Math.round((x.length / SR) * 1000),
    peak: +pk.toFixed(2),
    crest: +(20 * Math.log10(pk / Math.sqrt(body.energy / win(25) + 1e-20))).toFixed(1),
    t50: Math.round((t50 / SR) * 1000),
    t90: Math.round((t90 / SR) * 1000),
    spike: +(one.energy / total).toFixed(2),
    flat: +(Math.exp(logSum / (b - a)) / (sum / (b - a))).toFixed(2),
    line: +(10 * Math.log10(vals[vals.length - 1] / med)).toFixed(0),
    low: +(band(20, 300) / all).toFixed(2),
    mid: +(band(300, 1500) / all).toFixed(2),
    high: +(band(1500, 20000) / all).toFixed(2),
  };
}

if (process.argv[1] && process.argv[1].endsWith('pop-audit.mjs')) {
  for (const id of process.argv.slice(2)) {
    const set = JSON.parse(readFileSync(join(root, 'src/audio/sets', `${id}.json`), 'utf8'));
    console.log(`\n${id}: ${set.pops.files.length} pops`);
    console.log('file        level  ms  peak crest t50 t90 spike flat line  low  mid high');
    for (const f of set.pops.files) {
      const m = auditPop(mono(decode(join(root, 'public/audio', id, f.file), 0, 0, 2)));
      const c = (v, n) => String(v).padStart(n);
      console.log(
        `${f.file} ${c(f.levelDb, 6)} ${c(m.ms, 3)} ${c(m.peak, 5)} ${c(m.crest, 5)} ${c(m.t50, 3)} ${c(m.t90, 3)} ${c(m.spike, 5)} ${c(m.flat, 4)} ${c(m.line, 4)} ${c(m.low, 4)} ${c(m.mid, 4)} ${c(m.high, 4)}`,
      );
    }
  }
}
