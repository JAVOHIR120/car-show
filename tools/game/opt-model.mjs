// Needs, in a folder of its own (not the site's dependencies): npm i @gltf-transform/core@4.5.1
// @gltf-transform/extensions@4.5.1 @gltf-transform/functions@4.5.1 meshoptimizer@0.25.0 sharp@0.35.6
// (sharp at the version @gltf-transform/functions brings, or two copies of libvips clash).
//
// Optimise a downloaded glTF/GLB for the web game: weld, optional simplify, drop unused vertex
// streams, colour textures to WebP at one size and data textures (normal, roughness/metal, AO) at
// another, blended materials to cut-outs, meshopt compression.
//
//   node tools/game/opt-model.mjs in.glb out.glb [--color 2048] [--data 1024] [--ratio 1]
//        [--error 0.001] [--strip] [--drop name,name] [--keep-tangents] [--opaque]
// --strip: untextured parts lose normals and UVs so they simplify (the game creases normals back)
// --drop: nodes whose name contains one of these are left out
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, reorder, resample, unpartition, flatten, join } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const [input, output, ...rest] = process.argv.slice(2);
const opt = (name, d) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? d : rest[i + 1];
};
const flag = (name) => rest.includes(`--${name}`);
const color = Number(opt('color', 2048));
const data = Number(opt('data', 1024));
const ratio = Number(opt('ratio', 1));
const error = Number(opt('error', 0.001));

await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const root = doc.getRoot();

const tris = () => {
  let n = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return Math.round(n);
};
console.log('in:', tris(), 'triangles');

// parts nobody wants (a model's own patch of ground, a billboard): by node name
const drop = String(opt('drop', '')).split(',').filter(Boolean);
for (const n of root.listNodes()) if (drop.some((d) => n.getName().includes(d))) n.dispose();
await doc.transform(dedup(), prune(), weld());
// animations are not played (the scenery stands still), and they keep nodes from being joined
for (const a of root.listAnimations()) a.dispose();
// one draw per material: the parts that share one are joined
await doc.transform(flatten(), join({ keepNamed: false }), weld());
// untextured parts: their normals and UVs only split vertices; drop them so the simplifier can
// collapse edges (the game rebuilds creased normals on load)
if (flag('strip')) {
  for (const m of root.listMeshes()) {
    for (const p of m.listPrimitives()) {
      const mat = p.getMaterial();
      const textured = mat && ['BaseColor', 'Normal', 'MetallicRoughness', 'Emissive', 'Occlusion'].some((sl) => mat[`get${sl}Texture`]());
      if (textured) continue;
      for (const sem of p.listSemantics()) if (sem === 'NORMAL' || sem.startsWith('TEXCOORD') || sem === 'TANGENT') p.setAttribute(sem, null);
    }
  }
  await doc.transform(weld());
}
if (ratio < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error, lockBorder: false }));

// vertex streams nothing reads: extra UV sets (unless a texture uses them), tangents (three derives them)
const usedUV = new Set([0]);
for (const mat of root.listMaterials()) {
  for (const sl of ['BaseColor', 'Emissive', 'Normal', 'MetallicRoughness', 'Occlusion']) {
    if (mat[`get${sl}Texture`]()) usedUV.add(mat[`get${sl}TextureInfo`]().getTexCoord());
  }
}
for (const m of root.listMeshes()) {
  for (const p of m.listPrimitives()) {
    for (const sem of p.listSemantics()) {
      const uv = /^TEXCOORD_(\d+)$/.exec(sem);
      if (uv && !usedUV.has(Number(uv[1]))) p.setAttribute(sem, null);
      if (sem === 'TANGENT' && !flag('keep-tangents')) p.setAttribute(sem, null);
    }
  }
}
// blending is for glass, and sorts badly at this size: cut-outs instead (or opaque)
for (const mat of root.listMaterials()) {
  if (mat.getAlphaMode() === 'BLEND') {
    mat.setAlphaMode(flag('opaque') ? 'OPAQUE' : 'MASK');
    mat.setAlphaCutoff(0.5);
  }
}

// colour textures at `color`, data textures at `data`
function m_has(tex, s) {
  return root.listMaterials().some((m) => m[`get${s}Texture`]?.() === tex);
}
const colourTex = root.listTextures().filter((t) => m_has(t, 'BaseColor') || m_has(t, 'Emissive'));
const dataTex = root.listTextures().filter((t) => !colourTex.includes(t));
const name = (t, i) => t.setName(t.getName() || `t${i}`);
root.listTextures().forEach(name);
for (const t of root.listTextures()) {
  const max = colourTex.includes(t) ? color : data;
  const buf = Buffer.from(t.getImage());
  const meta = await sharp(buf).metadata();
  const img = sharp(buf).toColourspace('srgb');
  const size = Math.min(max, meta.width, meta.height);
  const out = await img.resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).webp({ quality: colourTex.includes(t) ? 86 : 92, effort: 5 }).toBuffer();
  t.setImage(new Uint8Array(out)).setMimeType('image/webp');
  if (t.getURI()) t.setURI(t.getURI().replace(/\.(png|jpe?g)$/i, '.webp'));
}
doc.createExtension(EXTTextureWebP).setRequired(true);

await doc.transform(prune(), reorder({ encoder: MeshoptEncoder }), resample(), unpartition());
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(output, doc);

console.log('out:', tris(), 'triangles,', root.listTextures().map((t) => `${t.getName()} ${t.getSize()?.join('x')}`).join(', '));
