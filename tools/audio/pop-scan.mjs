// Scan a take for exhaust cracks that can be cut out as they are, with no processing: how far each
// one stands above the sound just before it (the engine or the overrun burble), how long it rings,
// and how much of it is crack (energy above 1.5 kHz) rather than thump.
// The old way lifted the cracks out of loud engine sound by spectral subtraction; what that leaves
// is a crack with holes in its spectrum and a watery, ringing residue ("musical noise"). The owner
// heard it at once: "popcorn soundlari juda rasvo eshitiladi" (2026-12-10). A crack 20 dB over its
// background needs no help: the background is too quiet to hear next to it.
// usage: node tools/audio/pop-scan.mjs <file> [from=0] [to=0] [minExcess=12] [show=25]
import { decode, mono, SR } from './lib.mjs';
import { findPops, isRevOnset, refineOnset, isClipped, highPass } from './pops.mjs';

const rms = (x, a, b) => {
  a = Math.max(0, a);
  b = Math.min(x.length, b);
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return 10 * Math.log10(s / Math.max(1, b - a) + 1e-14);
};

/**
 * Measure one crack: its onset `on` (sample index, from refineOnset).
 * @returns {{snr:number, peakDb:number, crackDb:number, bgDb:number, end:number, ms:number, hf:number}}
 */
export function measureCrack(x, hf, on) {
  const ms = (v) => Math.round((v * SR) / 1000);
  const bgDb = rms(x, on - ms(70), on - ms(4));
  let crackDb = -200;
  let at = on;
  for (let i = on; i < on + ms(40); i += ms(1)) {
    const r = rms(x, i, i + ms(5));
    if (r > crackDb) {
      crackDb = r;
      at = i;
    }
  }
  // the tail: until the level is back within 4 dB of the background (at most 320 ms)
  let end = at;
  while (end < at + ms(320) && rms(x, end, end + ms(10)) > bgDb + 4) end += ms(2);
  let pk = 0;
  for (let i = on; i < end + ms(10); i++) pk = Math.max(pk, Math.abs(x[i] ?? 0));
  const eAll = rms(x, on, on + ms(30));
  const eHf = rms(hf, on, on + ms(30));
  return { snr: crackDb - bgDb, peakDb: 20 * Math.log10(pk + 1e-9), crackDb, bgDb, end, ms: ((end - on) * 1000) / SR, hf: Math.pow(10, (eHf - eAll) / 10) };
}

/** All usable cracks in a take, loudest over their background first. */
export function scanTake(file, from = 0, to = 0, minExcess = 12) {
  const chs = decode(file, from, to, 2);
  const x = mono(chs);
  const hf = highPass(x, 1500);
  const found = findPops(x, { minExcess }).filter((p) => !isRevOnset(p));
  const out = [];
  for (let k = 0; k < found.length; k++) {
    const on = refineOnset(x, found[k].t);
    if (on < 0.08 * SR || on + 0.35 * SR > x.length) continue;
    const m = measureCrack(x, hf, on);
    const next = k + 1 < found.length ? found[k + 1].t * SR : Infinity;
    out.push({ t: from + on / SR, on, ...m, clipped: isClipped(chs, on, Math.round(0.05 * SR)), room: (next - on) / SR });
  }
  return { chs, x, cracks: out.sort((a, b) => b.snr - a.snr) };
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1].endsWith('pop-scan.mjs')) {
  const [file, from = '0', to = '0', minExcess = '12', show = '25'] = process.argv.slice(2);
  const { cracks } = scanTake(file, +from, +to, +minExcess);
  console.log(`${cracks.length} candidates`);
  console.log('   time    snr  peak   ms    hf  room  clip');
  for (const c of cracks.slice(0, +show)) {
    console.log(`${c.t.toFixed(3).padStart(8)} ${c.snr.toFixed(1).padStart(6)} ${c.peakDb.toFixed(1).padStart(5)} ${c.ms.toFixed(0).padStart(4)} ${c.hf.toFixed(2).padStart(5)} ${c.room.toFixed(2).padStart(5)}  ${c.clipped ? 'CLIP' : ''}`);
  }
}
