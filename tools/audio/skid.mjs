// Tyre squeal for the street ride, cut from a real recording: "Skids & Screeches Tarmac", take 4,
// a car skidding in circles on dry asphalt, recorded from a stand by Pole Position Production
// (Sonniss #GameAudioGDC 2018 bundle, royalty-free).
//
// The take holds the skidding car's engine too: its order lines sit below 1 kHz, the tyres'
// squeal in a band at 1.1 to 1.4 kHz with a second one at 2 to 2.4 kHz. A steep high-pass at
// 850 Hz keeps the tyres and drops the engine (the ride has an engine of its own).
// Two loops, each from the stretch where the take is steadiest:
//   squeal  101.4 to 104.9 s: the tyres screaming, the car sliding hard toward the microphone;
//   scrub    81.2 to  87.2 s: the softer hiss and chirp of tyres just past their grip.
// Each loop's end is blended into its start with equal-power weights (the content is noise-like,
// so a plain amplitude fade would dip by 3 dB in the middle of the seam).
//
//   node tools/audio/skid.mjs
// writes public/audio/road/skid_*.mp3 and src/audio/sets/road.json
import { writeFileSync } from 'node:fs';
import { decode, mono, rmsDb, writeMp3, SR } from './lib.mjs';

const SOURCE = 'assets-src/sounds/skids/skids_t4_circles.flac';
const PARTS = [
  { name: 'squeal', from: 101.4, seconds: 3.5 },
  { name: 'scrub', from: 81.2, seconds: 6.0 },
];
const FADE = 0.4; // seconds of seam
const PAD = 0.08; // lead-in and tail round the loop (codec padding)
const LEVEL = -20; // dB RMS of each loop

/** Second-order Butterworth high-pass, run twice: 24 dB per octave. */
function highpass(x, hz) {
  const w = (2 * Math.PI * hz) / SR;
  const cw = Math.cos(w);
  const al = Math.sin(w) / (2 * Math.SQRT1_2);
  const a0 = 1 + al;
  const b0 = (1 + cw) / 2 / a0;
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - al) / a0;
  let y = x;
  for (let pass = 0; pass < 2; pass++) {
    const out = new Float32Array(y.length);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let i = 0; i < y.length; i++) {
      const v = b0 * y[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = y[i];
      y2 = y1;
      y1 = v;
      out[i] = v;
    }
    y = out;
  }
  return y;
}

const out = {
  credit: 'Tyres: “Skids & Screeches Tarmac”, Pole Position Production · Sonniss #GameAudioGDC',
};
for (const p of PARTS) {
  // a second of run-in before the part so the filter has settled
  const raw = mono(decode(SOURCE, p.from - 1, p.from + p.seconds + FADE + 0.2, 1));
  const x = highpass(raw, 850).subarray(SR);
  const L = Math.round(p.seconds * SR);
  const X = Math.round(FADE * SR);
  const loop = new Float32Array(L);
  for (let i = 0; i < L; i++) loop[i] = x[i];
  for (let i = 0; i < X; i++) {
    const t = i / X;
    loop[i] = x[L + i] * Math.cos((t * Math.PI) / 2) + x[i] * Math.sin((t * Math.PI) / 2);
  }
  const gain = 10 ** ((LEVEL - rmsDb(loop)) / 20);
  for (let i = 0; i < L; i++) loop[i] *= gain;
  const P = Math.round(PAD * SR);
  const full = new Float32Array(P + L + P);
  for (let i = 0; i < full.length; i++) full[i] = loop[(((i - P) % L) + L) % L];
  const file = `skid_${p.name}.mp3`;
  writeMp3(`public/audio/road/${file}`, [full]);
  out[p.name] = { file, loopStart: +(P / SR).toFixed(5), loopEnd: +((P + L) / SR).toFixed(5) };
  console.log(p.name, `${p.seconds}s`, `gain ${(20 * Math.log10(gain)).toFixed(1)} dB`);
}
writeFileSync('src/audio/sets/road.json', `${JSON.stringify(out, null, 2)}\n`);
console.log('wrote src/audio/sets/road.json');
