// The Port's sound around the track, from real recordings (Sonniss #GameAudioGDC bundles, royalty
// free, commercial use allowed, no attribution required):
//   port_night        Alexander Kopeikin, "St Petersburg": a port at night, cranes unloading cargo,
//                     loud impacts, crickets behind (2016 bundle)
//   terminal_distant  Tone Glow Libraries, "Inland Port": a container terminal 300 m off, trucks,
//                     cranes, alarms, metallic booms (2019 bundle)
//   dock_loading      West Wolf, "Dock Ambiences and SFX": trucks, cranes, loading a cargo ship
//                     (2017 bundle)
//   water_lapping     Ivo Vicic, "Northern Mediterranean soundscapes": water lapping against a
//                     harbour wall and a ship's hull (2023 bundle)
//
// From each take the steadiest stretch of the wanted length is kept (its loudness closest to the
// take's own middle, the least swing from second to second, no second far louder than the rest),
// its end blended into its start with equal-power weights so it loops without a seam, and set to
// a level. Stereo is kept: these are beds around the listener.
//
//   node tools/audio/port-ambience.mjs
// reads assets-src/sounds/port/*.flac, writes public/audio/port/*.mp3 and src/audio/sets/port.json
import { writeFileSync } from 'node:fs';
import { decode, mono, rmsDb, writeMp3, SR } from './lib.mjs';

const TAKES = [
  { id: 'port_night', seconds: 60, level: -22 },
  { id: 'terminal_distant', seconds: 60, level: -22 },
  { id: 'dock_loading', seconds: 45, level: -21 },
  { id: 'water_lapping', seconds: 30, level: -21 },
];
const FADE = 3.0; // seconds of seam
const PAD = 0.1; // codec padding round the loop

const set = {};
for (const t of TAKES) {
  const all = decode(`assets-src/sounds/port/${t.id}.flac`, 0, 0, 2);
  const m = mono(all);
  const n = m.length;
  // loudness of every second
  const sec = [];
  for (let a = 0; a + SR <= n; a += SR) sec.push(rmsDb(m, a, a + SR));
  const sorted = [...sec].sort((a, b) => a - b);
  const middle = sorted[sorted.length >> 1];
  // the best window, scored every 2 s
  const len = t.seconds + FADE;
  let best = { score: Infinity, from: 0 };
  for (let s = 1; s + len + 1 < sec.length; s += 2) {
    const w = sec.slice(s, s + Math.ceil(len));
    const mean = w.reduce((a, b) => a + b, 0) / w.length;
    const swing = Math.sqrt(w.reduce((a, b) => a + (b - mean) ** 2, 0) / w.length);
    const loudest = Math.max(...w);
    const score = Math.abs(mean - middle) + 0.6 * swing + Math.max(0, loudest - middle - 10) * 2;
    if (score < best.score) best = { score, from: s, mean, swing, loudest };
  }
  // cut, then lay the tail over the head with equal-power weights
  const a = Math.round(best.from * SR);
  const L = Math.round(t.seconds * SR);
  const F = Math.round(FADE * SR);
  const out = all.map((ch) => {
    const loop = ch.slice(a, a + L);
    for (let i = 0; i < F; i++) {
      const k = i / F;
      loop[i] = loop[i] * Math.sin((k * Math.PI) / 2) + ch[a + L + i] * Math.cos((k * Math.PI) / 2);
    }
    return loop;
  });
  // level, and a little padding at each end that the player skips (loopStart/loopEnd)
  const now = rmsDb(mono(out));
  const g = 10 ** ((t.level - now) / 20);
  const P = Math.round(PAD * SR);
  const padded = out.map((ch) => {
    const x = new Float32Array(ch.length + 2 * P);
    for (let i = 0; i < ch.length; i++) x[P + i] = ch[i] * g;
    // the padding repeats the loop's own neighbours so the codec's edges hear continuous sound
    for (let i = 0; i < P; i++) {
      x[i] = ch[ch.length - P + i] * g;
      x[P + ch.length + i] = ch[i] * g;
    }
    return x;
  });
  writeMp3(`public/audio/port/${t.id}.mp3`, padded);
  set[t.id] = { file: `${t.id}.mp3`, loopStart: PAD, loopEnd: PAD + t.seconds };
  console.log(t.id, `from ${best.from}s`, `mean ${best.mean.toFixed(1)} dB, swing ${best.swing.toFixed(1)}, loudest ${best.loudest.toFixed(1)}, take middle ${middle.toFixed(1)}`);
}
writeFileSync('src/audio/sets/port.json', JSON.stringify(set, null, 2) + '\n');
console.log('done');
