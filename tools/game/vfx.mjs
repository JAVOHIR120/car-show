// The effects' pictures for the game, as WebP with alpha in public/game/vfx/:
//  - flipbooks of real-looking fire and smoke rendered by Unity Labs ("Free VFX image sequences and
//    flipbooks", 2016, CC0): explosions, a fireball, a flame, wispy smoke, a disc of smoke;
//  - particles from Kenney's "Particle Pack" and "Smoke Particles" (CC0): an electric arc, a streak,
//    a burst, a flare, a glow, a ring, and the two smoke puffs laid out as 5 x 5 flipbooks.
//
//   node tools/game/vfx.mjs     (needs ffmpeg; sources in assets-src/game/vfx/)
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const U = 'assets-src/game/vfx/unity';
const K = 'assets-src/game/vfx/kenney';
const OUT = 'public/game/vfx';
mkdirSync(OUT, { recursive: true });

const ff = (args) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', ...args]);
  if (r.status !== 0) throw new Error(r.stderr.toString());
};
const webp = (input, out, filter = null, q = 88) =>
  ff(['-i', input, ...(filter ? ['-vf', filter] : []), '-c:v', 'libwebp', '-q:v', String(q), '-pix_fmt', 'yuva420p', '-frames:v', '1', `${OUT}/${out}.webp`]);

// flipbooks: [id, file, columns, rows]
const BOOKS = [
  ['explosion', `${U}/Explosion02/Explosion02_5x5.tga`, 5, 5],
  ['explosion_b', `${U}/Explosion01/Explosion01_5x5.tga`, 5, 5],
  ['fireball', `${U}/FireBall02/FireBall02_8x8.tga`, 8, 8],
  ['flame', `${U}/Flame02/Flame02_16x4.tga`, 16, 4],
  ['smoke', `${U}/WispySmoke01/WispySmoke01_8x8.tga`, 8, 8],
  ['disc', `${U}/DiscSmoke01/DiscSmoke01_16x4.tga`, 16, 4],
];
const manifest = {};
for (const [id, file, cols, rows] of BOOKS) {
  webp(file, id);
  manifest[id] = { file: `${id}.webp`, cols, rows };
}

// Kenney's puffs: 25 frames each, laid 5 x 5 on 1280 x 1280, each frame centred in its cell
for (const [id, dir, name] of [
  ['blacksmoke', `${K}/smoke/PNG/Black smoke`, 'blackSmoke'],
  ['puff', `${K}/smoke/PNG/White puff`, 'whitePuff'],
]) {
  const inputs = [];
  const parts = [];
  for (let i = 0; i < 25; i++) {
    inputs.push('-i', `${dir}/${name}${String(i).padStart(2, '0')}.png`);
    parts.push(`[${i}]scale=256:256:force_original_aspect_ratio=decrease,pad=256:256:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba[f${i}]`);
  }
  const layout = Array.from({ length: 25 }, (_, i) => `${(i % 5) * 256}_${Math.floor(i / 5) * 256}`).join('|');
  const filter = `${parts.join(';')};${Array.from({ length: 25 }, (_, i) => `[f${i}]`).join('')}xstack=inputs=25:layout=${layout}:fill=0x00000000,scale=1024:1024`;
  ff([...inputs, '-filter_complex', filter, '-c:v', 'libwebp', '-q:v', '88', '-pix_fmt', 'yuva420p', '-frames:v', '1', `${OUT}/${id}.webp`]);
  manifest[id] = { file: `${id}.webp`, cols: 5, rows: 5 };
}

// single particles: white on transparent (the palette ones carry their alpha in the palette)
for (const [id, file] of [
  ['arc', 'spark_05'],
  ['arc_b', 'spark_06'],
  ['streak', 'trace_04'],
  ['burst', 'scorch_02'],
  ['flare', 'flare_01'],
  ['glow', 'light_01'],
  ['ring', 'circle_05'],
  ['spark', 'spark_01'],
  ['muzzle', 'muzzle_03'],
]) {
  webp(`${K}/particle/PNG/${file}.png`, id, 'scale=256:256,format=rgba', 90);
  manifest[id] = { file: `${id}.webp`, cols: 1, rows: 1 };
}
writeFileSync('src/game/combat/vfx.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(Object.keys(manifest).join(' '));
