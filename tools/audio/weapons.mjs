// The sounds of the weapons, the hits and the crashes, from real recordings (Sonniss #GameAudioGDC
// bundles 2016-2024, royalty-free, commercial use allowed, no attribution required; each take named
// in CREDITS.md).
//
// Each one-shot starts at its own onset: the loudest moment of the take is found, then the place
// before it where the sound rises out of the noise (30 dB under that peak); a few milliseconds
// earlier the cut begins, so nothing of the attack is lost and nothing silent comes before it. It
// is cut to the length the game needs, faded out over its last part, made mono (the game places
// it in space) and set to a peak of -1 dBFS (the game sets each one's level). The loops (the arc's
// hum, the fire) keep their stretch and are blended end into start.
//
//   node tools/audio/weapons.mjs
// reads assets-src/sounds/weapons/*.wav, writes public/audio/weapons/*.mp3 and
// src/audio/sets/weapons.json (each sound's length, and the loops' points)
import { writeFileSync } from 'node:fs';
import { decode, mono, writeMp3, SR } from './lib.mjs';

// id: max seconds, fade (share of the end), first: 'peak' (cut at the loudest event's onset) or
// 'start' (the take's own start), loop: seconds of a seamless loop
const SOUNDS = {
  pickup_a: { max: 0.6, fade: 0.4 },
  pickup_b: { max: 1.4, fade: 0.5 },
  missile_launch: { max: 1.6, fade: 0.5 },
  missile_launch_b: { max: 1.2, fade: 0.5 },
  missile_fly: { max: 2.4, fade: 0.35, first: 'start' },
  explosion_large: { max: 3.6, fade: 0.55 },
  explosion_med: { max: 3.0, fade: 0.55 },
  explosion_short: { max: 1.3, fade: 0.45 },
  explosion_far: { max: 3.4, fade: 0.55 },
  explosion_whoosh: { max: 3.4, fade: 0.5 },
  mine_explosion: { max: 3.2, fade: 0.55 },
  mine_place: { max: 0.6, fade: 0.3, first: 'start' },
  mine_beep: { max: 0.65, fade: 0.1, first: 'start' },
  bolt_shot: { max: 0.9, fade: 0.5 },
  bolt_shot_b: { max: 0.8, fade: 0.5 },
  bolt_hit: { max: 1.1, fade: 0.5 },
  bolt_hit_b: { max: 0.8, fade: 0.5 },
  pulse_blast: { max: 1.8, fade: 0.5 },
  pulse_blast_b: { max: 2.4, fade: 0.5 },
  shock: { max: 1.6, fade: 0.5 },
  boost: { max: 2.6, fade: 0.45 },
  shield: { max: 2.2, fade: 0.5 },
  repair: { max: 2.4, fade: 0.45, first: 'start' },
  reflect: { max: 1.6, fade: 0.55 },
  crash_concrete: { max: 2.4, fade: 0.5 },
  crash_metal: { max: 2.8, fade: 0.55 },
  crash_big: { max: 3.0, fade: 0.55 },
  metal_hit: { max: 1.8, fade: 0.55 },
  debris: { max: 2.2, fade: 0.5 },
  metal_big: { max: 2.8, fade: 0.55 },
  glass: { max: 2.2, fade: 0.5 },
  arc_loop: { loop: 4.0 },
  fire_loop: { loop: 10.0, from: 40 },
};

const db = (x) => 20 * Math.log10(Math.max(1e-9, x));
const set = {};
for (const [id, o] of Object.entries(SOUNDS)) {
  const x = mono(decode(`assets-src/sounds/weapons/${id}.wav`, 0, 0, 2));
  let out;
  if (o.loop) {
    // a steady stretch, its end laid over its start with equal-power weights
    const a = Math.round((o.from ?? 0.5) * SR);
    const L = Math.round(o.loop * SR);
    const F = Math.round(Math.min(1.0, o.loop * 0.25) * SR);
    out = x.slice(a, a + L);
    for (let i = 0; i < F; i++) {
      const k = i / F;
      out[i] = out[i] * Math.sin((k * Math.PI) / 2) + x[a + L + i] * Math.cos((k * Math.PI) / 2);
    }
  } else {
    // 10 ms windows: the loudest, then back to where the sound starts
    const win = Math.round(0.01 * SR);
    const rms = [];
    for (let i = 0; i + win <= x.length; i += win) {
      let s = 0;
      for (let j = i; j < i + win; j++) s += x[j] * x[j];
      rms.push(Math.sqrt(s / win));
    }
    let start = 0;
    if (o.first !== 'start') {
      let top = 0;
      for (let k = 1; k < rms.length; k++) if (rms[k] > rms[top]) top = k;
      let k = top;
      while (k > 0 && db(rms[k]) > db(rms[top]) - 30) k--;
      start = Math.max(0, k * win - Math.round(0.006 * SR));
    } else {
      let k = 0;
      const top = Math.max(...rms);
      while (k < rms.length && db(rms[k]) < db(top) - 40) k++;
      start = Math.max(0, k * win - Math.round(0.004 * SR));
    }
    const L = Math.min(x.length - start, Math.round(o.max * SR));
    out = x.slice(start, start + L);
    // a 2 ms fade in (no click), the fade out over the last share
    const fi = Math.round(0.002 * SR);
    for (let i = 0; i < fi; i++) out[i] *= i / fi;
    const fo = Math.round(L * o.fade);
    for (let i = 0; i < fo; i++) out[L - 1 - i] *= (i / fo) ** 1.5;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const g = 10 ** (-1 / 20) / Math.max(1e-6, peak);
  for (let i = 0; i < out.length; i++) out[i] *= g;
  writeMp3(`public/audio/weapons/${id}.mp3`, [out]);
  set[id] = o.loop ? { file: `${id}.mp3`, seconds: +(out.length / SR).toFixed(3), loop: true } : { file: `${id}.mp3`, seconds: +(out.length / SR).toFixed(3) };
  console.log(id.padEnd(18), `${(out.length / SR).toFixed(2)} s`, o.loop ? 'loop' : '');
}
writeFileSync('src/audio/sets/weapons.json', JSON.stringify(set, null, 2) + '\n');
console.log('done');
