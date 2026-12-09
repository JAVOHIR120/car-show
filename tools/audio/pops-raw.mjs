// Rebuild a set's exhaust cracks from real recordings, cut out as they are (no spectral
// subtraction, no pitch work, no lossy coding): 24-bit WAV, the crack with its own natural tail.
// Replaces the pop bank of src/audio/sets/<set>.json and public/audio/<set>/pop_*.
// usage: node tools/audio/pops-raw.mjs <set>
//
// recipe.pops.raw = [{ src | file, regions: [[from, to]], minSnr, level? }]
//   src   a key of recipe.sources (the car's own take), or
//   file  a path under assets-src/sounds (a take of another car, used where the car's own takes
//         hold too few clean cracks); `level` then sets its cracks' level in dB over the idle
//   minSnr how far (dB) a crack must stand over the sound just before it to be used raw
// recipe.pops.count: how many cracks the bank keeps (the cleanest).
import { readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mono, peak, gain, writeWav, rmsDb, decode, SR } from './lib.mjs';
import { scanTake } from './pop-scan.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const id = process.argv[2];
const recipe = (await import(pathToFileURL(join(root, 'tools/audio/recipes', `${id}.mjs`)).href)).default;
const P = recipe.pops;
if (!P?.raw) throw new Error(`${id}: recipe.pops.raw is missing`);
const srcDir = join(root, 'assets-src/sounds');
const outDir = join(root, 'public/audio', id);
const setFile = join(root, 'src/audio/sets', `${id}.json`);
const set = JSON.parse(readFileSync(setFile, 'utf8'));
const db = (x) => 20 * Math.log10(x);

// The idle of the car's own take: the reference every level is measured against.
const idle = recipe.loops[0];
const idleRms = rmsDb(mono(decode(join(srcDir, recipe.sources[idle.src]), idle.from, idle.to, 2)));

const picked = [];
for (const take of P.raw) {
  const file = join(srcDir, take.file ?? recipe.sources[take.src]);
  for (const [from, to] of take.regions) {
    const { chs, cracks } = scanTake(file, from, to, take.minExcess ?? 10);
    for (const c of cracks) {
      if (c.clipped || c.snr < (take.minSnr ?? 12) || c.room < 0.05 || c.peakDb < -32) continue;
      if (picked.some((p) => p.file === file && Math.abs(p.t - c.t) < 0.03)) continue;
      // From 1.5 ms before the crack to the end of its ring (or the next crack), 60 to 100 ms:
      // past that, what rings on is the engine itself (a slice of engine tone under a crack
      // reads as a blip of revs, not as a pop).
      const a = c.on - Math.round(0.0015 * SR);
      const len = Math.max(0.06, Math.min(P.maxLen ?? 0.1, c.room - 0.004, (c.end - c.on) / SR + 0.03));
      const b = c.on + Math.round(len * SR);
      let out = chs.map((ch) => ch.slice(a, b));
      // The edges: a 1.5 ms rise into the crack, a raised-cosine fade over the last 35 %, and the
      // DC and rumble below 25 Hz taken off (a one-pole high-pass, run in both directions).
      const fin = Math.round(0.0015 * SR);
      const fout = Math.round(out[0].length * 0.35);
      const k = Math.exp((-2 * Math.PI * 25) / SR);
      out = out.map((ch) => {
        const y = Float32Array.from(ch);
        for (const dir of [1, -1]) {
          let px = 0;
          let py = 0;
          for (let n = 0; n < y.length; n++) {
            const i = dir > 0 ? n : y.length - 1 - n;
            const v = y[i];
            py = k * (py + v - px);
            px = v;
            y[i] = py;
          }
        }
        for (let i = 0; i < fin; i++) y[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fin);
        for (let i = 0; i < fout; i++) y[y.length - 1 - i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fout);
        return y;
      });
      // A crack is sharp: its peak stands well over the RMS of its loudest 25 ms (8 to 16 dB).
      // Under 9 dB it is a dull thump or a slice of revs, not the crack the owner wants to hear.
      const m = mono(out);
      const w = Math.round(0.025 * SR);
      let loud = 0;
      let pk = 0;
      for (let i = 0; i < m.length; i++) pk = Math.max(pk, Math.abs(m[i]));
      for (let i = 0; i + w <= m.length; i += Math.round(0.002 * SR)) {
        let e = 0;
        for (let j = i; j < i + w; j++) e += m[j] * m[j];
        loud = Math.max(loud, e / w);
      }
      const crest = db(pk / Math.sqrt(loud));
      if (crest < (P.minCrest ?? 9)) continue;
      picked.push({ file, take, t: c.t, snr: c.snr, crackDb: c.crackDb, out, ms: len * 1000, hf: c.hf, crest });
    }
  }
}

// The cleanest `count`, then in the order they were recorded.
const best = picked.sort((p, q) => q.snr - p.snr).slice(0, P.count ?? 12);
// Levels: the car's own cracks against its idle; another car's around the level the recipe gives.
const foreign = best.filter((p) => p.take.file);
const foreignMid = foreign.length ? foreign.map((p) => p.crackDb).sort((a, b) => a - b)[foreign.length >> 1] : 0;
for (const p of best) p.levelDb = p.take.file ? (p.take.level ?? 10) + (p.crackDb - foreignMid) : p.crackDb - idleRms;
best.sort((p, q) => (p.file === q.file ? p.t - q.t : p.file < q.file ? -1 : 1));

for (const f of readdirSync(outDir)) if (/^pop_\d+\.(mp3|wav)$/.test(f)) rmSync(join(outDir, f));
const files = [];
const report = [];
for (const [i, p] of best.entries()) {
  // Stored with the crack's loudest 5 ms at -14 dBFS RMS, never over 0.97.
  let out = gain(p.out, Math.pow(10, (-14 - p.crackDb) / 20));
  const pk = peak(out);
  const scale = pk > 0.97 ? 0.97 / pk : 1;
  if (scale < 1) out = gain(out, scale);
  const file = `pop_${String(i + 1).padStart(2, '0')}.wav`;
  writeWav(join(outDir, file), out);
  files.push({ file, levelDb: +p.levelDb.toFixed(1), trimDb: +(-db(scale)).toFixed(1), duration: +(out[0].length / SR).toFixed(3) });
  report.push(`${file}  ${p.file.split(/[\\/]/).pop().slice(0, 34).padEnd(34)} ${p.t.toFixed(3).padStart(8)}s  +${p.snr.toFixed(1)} dB clean  crest ${p.crest.toFixed(1)}  ${p.ms.toFixed(0)} ms  hf ${p.hf.toFixed(2)}  level ${p.levelDb.toFixed(1)}`);
}
const { raw, ...rest } = P;
set.pops = { gain: rest.gain ?? 1, rate: rest.rate ?? 8, burst: rest.burst ?? 6, peak: rest.peak ?? 10, from: rest.from ?? 0.38, quick: rest.quick ?? 0.4, shift: rest.shift ?? 0.6, limiter: rest.limiter ?? 0.5, files };
writeFileSync(setFile, JSON.stringify(set, null, 2) + '\n');
console.log(report.join('\n'));
console.log(`${id}: ${best.length} cracks kept of ${picked.length} clean candidates`);
