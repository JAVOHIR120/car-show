// Fetch the race tracks' CC0 surfaces and props from Poly Haven (https://polyhaven.com, CC0) and
// make the web versions: textures as WebP in public/game/tex/, models as optimised GLB (meshopt,
// WebP) in public/game/models/. Sources stay in assets-src/game/polyhaven/ (not deployed).
//
//   node tools/game/fetch-assets.mjs            fetch what is missing, then convert
// Sequential and resumable: a file already on disk is not fetched again.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const SRC = 'assets-src/game/polyhaven';
const TEX = 'public/game/tex';
const MOD = 'public/game/models';
const UA = { 'User-Agent': 'asset-fetch/1.0' };

// surfaces: id, resolution, maps (diff = colour, nor_gl = normal, rough = roughness, arm = AO/rough/metal)
const TEXTURES = [
  ['asphalt_track', '2k', ['diff', 'nor_gl', 'rough']],
  ['concrete_floor_worn_001', '2k', ['diff', 'nor_gl', 'rough']],
  ['container_side', '1k', ['nor_gl', 'arm']],
];
// the tracks' buildings, cranes, ship and lights come from Sketchfab (tools/game/models.json)
const MODELS = [];

async function json(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

async function download(url, file) {
  if (existsSync(file) && statSync(file).size > 0) return;
  mkdirSync(dirname(file), { recursive: true });
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw new Error(`${url}: ${r.status}`);
      writeFileSync(file, Buffer.from(await r.arrayBuffer()));
      console.log('got', file);
      return;
    } catch (err) {
      if (attempt >= 4) throw err;
      await new Promise((res) => setTimeout(res, 1500 * attempt));
    }
  }
}

function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}\n${r.stderr}`);
  return r.stdout;
}

mkdirSync(TEX, { recursive: true });
mkdirSync(MOD, { recursive: true });

for (const [id, res, maps] of TEXTURES) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const key = { diff: 'Diffuse', nor_gl: 'nor_gl', rough: 'Rough', arm: 'arm' };
  for (const m of maps) {
    const entry = files[key[m]]?.[res]?.jpg ?? files[key[m]]?.[res]?.png;
    if (!entry) throw new Error(`${id}: no ${m} at ${res}`);
    const raw = join(SRC, id, `${id}_${m}_${res}${entry.url.endsWith('.png') ? '.png' : '.jpg'}`);
    await download(entry.url, raw);
    const out = join(TEX, `${id}_${m}.webp`);
    if (!existsSync(out)) {
      // colour lossy (q 86), normal and roughness near-lossless: their detail is the surface
      const q = m === 'diff' ? ['-q:v', '86'] : ['-q:v', '95'];
      run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-threads', '2', '-i', raw, '-c:v', 'libwebp', ...q, out]);
      console.log('webp', out);
    }
  }
}

for (const id of MODELS) {
  const files = await json(`https://api.polyhaven.com/files/${id}`);
  const g = files.gltf['1k'].gltf;
  const dir = join(SRC, id);
  const gltf = join(dir, `${id}_1k.gltf`);
  await download(g.url, gltf);
  for (const [rel, inc] of Object.entries(g.include ?? {})) await download(inc.url, join(dir, rel));
  const out = join(MOD, `${id}.glb`);
  if (!existsSync(out)) {
    run('npx', ['--yes', '@gltf-transform/cli@4.5.1', 'optimize', gltf, out, '--compress', 'meshopt', '--texture-compress', 'webp', '--texture-size', '1024', '--simplify', 'false']);
    console.log('glb', out);
  }
}
console.log('done');
