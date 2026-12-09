// Build one car's sound set from its recipe.
// usage: node tools/audio/build.mjs <recipe-id>
// Reads   tools/audio/recipes/<id>.mjs and assets-src/sounds/...
// Writes  public/audio/<id>/*.mp3 and src/audio/sets/<id>.json
import { writeFileSync, mkdirSync, statSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decode, mono, trackPeriod, trackComb, flatten, makeLoop, fadeEdges, rmsDb, peak, gain, writeMp3, SR } from './lib.mjs';
import { findPops, extractPop, isClipped, isRevOnset, refineOnset, trimTail } from './pops.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const id = process.argv[2];
const recipe = (await import(pathToFileURL(join(root, 'tools/audio/recipes', `${id}.mjs`)).href)).default;
const srcDir = join(root, 'assets-src/sounds');
const outDir = join(root, 'public/audio', id);
const src = (key) => join(srcDir, recipe.sources[key]);
const db = (x) => 20 * Math.log10(x);
const lin = (d) => Math.pow(10, d / 20);

const LOOP_RMS = recipe.loopRms ?? -22; // dBFS every loop is normalised to
const set = { id, credit: recipe.credit, loops: [] };
const report = [];

// --- rpm loops -------------------------------------------------------------------------
// Every loop is stored at LOOP_RMS; levelDb keeps how loud that stretch really was, relative to
// the idle. A take recorded with another gain is tied to the idle take through
// recipe.levelRefs[src] = { from, to }: an idling stretch of that take.
// recipe.loops    : the engine pulling (and the idle, first in the list)
// recipe.loopsOff : the engine on a closed throttle (real decelerations), optional
let idleSourceRms = null;
const takeOffsets = {};
function takeOffset(key) {
  if (key in takeOffsets) return takeOffsets[key];
  const ref = recipe.levelRefs?.[key];
  if (!ref) return (takeOffsets[key] = 0);
  const m = mono(decode(src(key), ref.from, ref.to, 2));
  return (takeOffsets[key] = idleSourceRms - rmsDb(m));
}

function cutLoop(l, prefix, isIdle) {
  const lead = 0.2;
  const chs = decode(src(l.src), Math.max(0, l.from - lead), l.to + lead, 2);
  const x = mono(chs);
  // Harmonic-comb tracker by default; the plain period tracker only where a recipe asks for it.
  const track = l.tracker === 'period'
    ? trackPeriod(x, l.hz, { tol: l.tol ?? 0.08, periods: l.periods ?? Math.max(6, Math.round(l.hz * 0.035)) })
    : trackComb(x, l.hz, { tol: l.tol ?? 0.08, sub: recipe.combSub ?? 4 });
  const flat = l.flatten === false ? { chs, period: SR / l.hz } : flatten(chs, track);
  const meanConf = track.conf.reduce((s, v) => s + v, 0) / track.conf.length;
  const available = flat.chs[0].length / SR - 2 * lead;
  const fade = l.fade ?? 0.1;
  const seconds = Math.min(l.seconds ?? 1.2, available - fade - 0.02);
  const loop = makeLoop(flat.chs, flat.period, {
    cyclePeriods: recipe.cyclePeriods,
    start: lead,
    seconds,
    fade,
  });
  const hz = SR / flat.period;
  const rpm = Math.round(hz * recipe.rpmPerHz);
  const sourceRms = rmsDb(mono(loop.chs));
  const g = lin(LOOP_RMS - sourceRms);
  let out = gain(loop.chs, g);
  const pk = peak(out);
  if (pk > 0.97) out = gain(out, 0.97 / pk);
  if (isIdle) idleSourceRms = sourceRms;
  // l.level overrides the measured level (a stretch driven more gently than its neighbours).
  const levelDb = isIdle ? 0 : (l.level ?? sourceRms + takeOffset(l.src) - idleSourceRms);
  const file = `${prefix}_${String(rpm).padStart(4, '0')}.mp3`;
  writeMp3(join(outDir, file), out);
  report.push(
    `${prefix.padEnd(4)} ${String(rpm).padStart(5)} rpm  ${hz.toFixed(2)} Hz  len ${loop.length.toFixed(3)}s (${loop.cycles} cycles)  conf ${meanConf.toFixed(2)}  src ${sourceRms.toFixed(1)} dB  level ${levelDb.toFixed(1)} dB  peak ${db(Math.min(pk, 0.97)).toFixed(1)}`,
  );
  return { file, rpm, loopStart: +loop.loopStart.toFixed(5), loopEnd: +loop.loopEnd.toFixed(5), levelDb: +levelDb.toFixed(1) };
}

for (const [index, l] of recipe.loops.entries()) set.loops.push(cutLoop(l, 'loop', index === 0));
if (recipe.loopsOff) set.loopsOff = recipe.loopsOff.map((l) => cutLoop(l, 'off', false)).sort((p, q) => p.rpm - q.rpm);
set.loops.sort((a, b) => a.rpm - b.rpm);

// --- exhaust pops -----------------------------------------------------------------------
// recipe.pops = { src, regions: [[from, to]], count, minExcess, rate, burst, shift, limiter }
// The cracks are found in the take, lifted out of the engine sound around them (pops.mjs) and
// stored at the loops' level, with the level they really had next to the idle.
if (recipe.pops?.raw) {
  // The cracks are cut raw by tools/audio/pops-raw.mjs (since 2026-12-10): keep the bank it wrote.
  try {
    set.pops = JSON.parse(readFileSync(join(root, 'src/audio/sets', `${id}.json`), 'utf8')).pops;
  } catch {
    report.push('pops: none yet, run tools/audio/pops-raw.mjs');
  }
} else if (recipe.pops) {
  const P = recipe.pops;
  const found = [];
  const dropped = { 'start of a rev': 0, 'on the tail of another': 0, clipped: 0, 'engine left in': 0 };
  for (const [from, to] of P.regions) {
    const chs = decode(src(P.src), from, to, 2);
    const x = mono(chs);
    // the starts of revs are taken out first, so they do not shorten the real pops next to them
    const all = findPops(x, { minExcess: P.minExcess ?? 16 });
    const pops = all.filter((p) => !isRevOnset(p));
    dropped['start of a rev'] += all.length - pops.length;
    for (let i = 0; i < pops.length; i++) {
      const p = pops[i];
      const on = refineOnset(x, p.t);
      const next = i + 1 < pops.length ? pops[i + 1].t - p.t : 9;
      const prev = i > 0 ? p.t - pops[i - 1].t : 9;
      if (prev < 0.035) {
        dropped['on the tail of another']++;
        continue;
      }
      const len = Math.round(Math.min(0.18, Math.max(0.05, next - 0.008)) * SR);
      if (on < 0.17 * SR || on + len + 0.07 * SR > x.length) continue;
      if (isClipped(chs, on, Math.round(0.05 * SR))) {
        dropped.clipped++; // the recorder ran out of range
        continue;
      }
      const out = trimTail(extractPop(chs, on, len));
      const m = mono(out);
      const pre = Math.round(0.003 * SR);
      const body = rmsDb(m, pre, Math.min(m.length, pre + Math.round(0.03 * SR)));
      const leak = rmsDb(m, 0, pre); // what is left before the crack: should be far below it
      // (Taking the background off harder does not rescue a crack on a loud, moving engine:
      // tried on the M4's at 38.6 s, what came out was a 1 ms click.)
      if (body - leak < 10) {
        dropped['engine left in']++;
        continue;
      }
      found.push({ at: from + p.t, excess: p.excess, out, body, leak, seconds: m.length / SR });
    }
  }
  // Keep the cracks one would hear: clean, and within 18 dB of the loudest clean one (the rest
  // are ticks at idle level).
  const clean = found;
  const loudest = Math.max(...clean.map((f) => f.body));
  const best = clean
    .filter((f) => f.body >= loudest - (P.window ?? 18))
    .sort((a, b) => b.excess - a.excess)
    .slice(0, P.count ?? 10)
    .sort((a, b) => a.at - b.at);
  // rate: cracks per second at full charge; burst: how many one charge gives; from: share of
  // the redline where this exhaust starts to pop; quick: seconds of pulling that fill the charge.
  // peak: the most cracks per second this exhaust gives.
  // gain: how much harder than their recorded level the cracks are played (the owner wants them
  // aggressive); window: how far under the loudest crack a quieter one may be and still be kept.
  set.pops = { gain: P.gain ?? 1, rate: P.rate ?? 8, burst: P.burst ?? 6, peak: P.peak ?? 10, from: P.from ?? 0.38, quick: P.quick ?? 0.4, shift: P.shift ?? 0.6, limiter: P.limiter ?? 0.5, files: [] };
  for (const [i, f] of best.entries()) {
    let out = gain(f.out, lin(LOOP_RMS - f.body));
    const pk = peak(out);
    const scale = pk > 0.97 ? 0.97 / pk : 1;
    if (scale < 1) out = gain(out, scale);
    const file = `pop_${String(i + 1).padStart(2, '0')}.mp3`;
    writeMp3(join(outDir, file), out);
    const levelDb = f.body + takeOffset(P.src) - idleSourceRms;
    set.pops.files.push({ file, levelDb: +levelDb.toFixed(1), trimDb: +(-db(scale)).toFixed(1), duration: +f.seconds.toFixed(3) });
    report.push(
      `pop ${String(i + 1).padStart(2)}  at ${f.at.toFixed(2)}s  +${f.excess.toFixed(0)} dB over the engine  ${(f.seconds * 1000).toFixed(0)} ms  level ${levelDb.toFixed(1)} dB  clean by ${(f.body - f.leak).toFixed(0)} dB`,
    );
  }
  report.push(
    `pops: ${best.length} kept of ${found.length} usable; dropped: ${Object.entries(dropped).map(([k, v]) => `${v} ${k}`).join(', ')}`,
  );
}

// --- one-shots, level matched to the idle loop -----------------------------------------
function oneShot(name, spec, matchWindow) {
  let chs = decode(src(spec.src), spec.from, spec.to, 2);
  // Match the idling part of the one-shot to the idle loop, so the hand-over is inaudible.
  const m = mono(chs);
  const [a, b] = matchWindow(m.length / SR);
  const local = rmsDb(m, Math.round(a * SR), Math.round(b * SR));
  let g = lin(LOOP_RMS - local) * (spec.trim ? lin(spec.trim) : 1);
  chs = gain(chs, g);
  const pk = peak(chs);
  let limited = false;
  if (pk > 0.985) {
    // Rare, short overs from the starter burst: soft clip instead of pulling the whole take down.
    const knee = 0.8;
    const room = 0.985 - knee;
    chs = chs.map((c) =>
      c.map((v) => {
        const a = Math.abs(v);
        return a <= knee ? v : Math.sign(v) * (knee + room * Math.tanh((a - knee) / room));
      }),
    );
    limited = true;
  }
  chs = fadeEdges(chs, spec.fadeIn ?? 0.004, spec.fadeOut ?? 0.06);
  const file = `${name}.mp3`;
  writeMp3(join(outDir, file), chs);
  report.push(`${name.padEnd(5)} ${(m.length / SR).toFixed(2)}s  idle part ${local.toFixed(1)} dB  gain ${db(g).toFixed(1)} dB  peak ${db(pk).toFixed(1)}${limited ? ' (soft clipped)' : ''}`);
  return { file, duration: +(m.length / SR).toFixed(3) };
}

if (recipe.start) {
  const s = recipe.start;
  const info = oneShot('start', s, (dur) => [dur - (s.matchTail ?? 1.5), dur - 0.1]);
  set.start = { ...info, runAt: s.runAt, profile: s.profile };
}
if (recipe.stop) {
  const s = recipe.stop;
  const info = oneShot('stop', s, () => [0.05, s.offAt - 0.1]);
  set.stop = { ...info, offAt: s.offAt };
}

// --- horn: attack + sustained loop + natural release ------------------------------------
if (recipe.horn) {
  const h = recipe.horn;
  const chs = decode(src(h.src), h.from, h.to, 2);
  const x = mono(chs);
  const pk = peak(chs);
  const g = (h.peak ?? 0.8) / pk;
  const body = gain(chs, g);
  // A horn is two reeds with unrelated pitches, so the loop length is found by similarity:
  // the length whose end looks most like its start (normalised cross-correlation, 40 ms window).
  const a = Math.round(h.sustain[0] * SR);
  const end = Math.round(h.sustain[1] * SR);
  const W = Math.round(0.04 * SR);
  let best = -2;
  let L = 0;
  for (let cand = Math.round(0.2 * SR); a + cand <= end && a + cand + W < x.length; cand++) {
    let num = 0;
    let e0 = 0;
    let e1 = 0;
    for (let i = 0; i < W; i += 2) {
      const u = x[a + i];
      const v = x[a + cand + i];
      num += u * v;
      e0 += u * u;
      e1 += v * v;
    }
    const score = num / Math.sqrt(e0 * e1 + 1e-20);
    if (score > best) {
      best = score;
      L = cand;
    }
  }
  const X = Math.round(0.012 * SR);
  const full = body.map((c) => {
    const o = Float32Array.from(c);
    // Blend what follows the loop end into the loop start, so end -> start is exact.
    for (let i = 0; i < X; i++) {
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / X);
      o[a + i] = c[a + L + i] * (1 - w) + c[a + i] * w;
    }
    return o;
  });
  writeMp3(join(outDir, 'horn.mp3'), fadeEdges(full, 0.002, 0.03));
  set.horn = {
    file: 'horn.mp3',
    duration: +(x.length / SR).toFixed(3),
    loopStart: +(a / SR).toFixed(5),
    loopEnd: +((a + L) / SR).toFixed(5),
    releaseAt: +h.release.toFixed(3),
    credit: h.credit,
  };
  report.push(`horn  loop ${(L / SR).toFixed(3)}s  similarity ${best.toFixed(3)}  release at ${h.release}s  gain ${db(g).toFixed(1)} dB`);
}

// --- gear shift clunks ------------------------------------------------------------------
if (recipe.shifts) {
  set.shifts = [];
  for (const [i, s] of recipe.shifts.entries()) {
    let chs = decode(src(s.src), s.from, s.to, 2);
    const pk = peak(chs);
    chs = fadeEdges(gain(chs, (s.peak ?? 0.7) / pk), 0.002, 0.04);
    const file = `shift_${i + 1}.mp3`;
    writeMp3(join(outDir, file), chs);
    set.shifts.push({ file, duration: +(chs[0].length / SR).toFixed(3) });
    report.push(`shift ${i + 1}  ${(chs[0].length / SR).toFixed(2)}s  src peak ${db(pk).toFixed(1)} dB`);
  }
}

set.idleRpm = set.loops[0].rpm;
mkdirSync(join(root, 'src/audio/sets'), { recursive: true });
writeFileSync(join(root, 'src/audio/sets', `${id}.json`), JSON.stringify(set, null, 2) + '\n');

let bytes = 0;
for (const f of [...set.loops.map((l) => l.file), ...(set.loopsOff ?? []).map((l) => l.file), ...(set.pops?.files ?? []).map((p) => p.file), set.start?.file, set.stop?.file, set.horn?.file, ...(set.shifts ?? []).map((s) => s.file)]) {
  if (f) bytes += statSync(join(outDir, f)).size;
}
console.log(report.join('\n'));
console.log(`set "${id}": ${set.loops.length} loops + ${(set.loopsOff ?? []).length} closed-throttle loops, ${(bytes / 1024).toFixed(0)} KB total`);
