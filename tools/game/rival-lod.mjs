// A rival's car: the light copy of one of the game's own cars, for the cars the player races
// against. The cabin is left out (nobody sees it at speed through tinted glass), the wheels are
// kept apart from the body (their materials renamed "<name>__wheel", so the game can split them
// by corner and spin each one), parts that share a material are joined, the rest simplified, the
// textures made small.
//
//   node rival.mjs <id> in.glb out.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, reorder, flatten, join, resample, unpartition, dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const CARS = {
  'bmw-m4': {
    wheelNodes: /^ARm4_vt_wheel|amdb11_brakedisc/,
    dropNodes: /buckedseat|interior|steer|doorpanel|pedal|gauge|_int_|INT_/i,
    dropMats: /interior|^ARm4_INT|INTER_|int_seams|etk_gauges|etkc_screen|etk_engine|common_engine|INT_Belt|speakers|symbols|int_decals/i,
    // at 0.12 and the default error the white paint showed wrinkles in its reflections up close
    ratio: 0.3,
    error: 0.0015,
  },
  aventador: {
    wheelMats: /^(Tires|Tires_2|Hubcap|Wheel_Screw|Brake_disk|Brake_disk_new|Wheels)$/,
    dropMats: /^(Interior|Engine|Logo_on_Seats|Floor_Grid|Display|Undercarriage)$/,
    ratio: 0.1,
    error: 0.0015,
  },
  'concept-gt': {
    wheelNodes: /^Wheel(Front|Rear)(L|R)$/,
    keepStatic: /BrakePad/,
    dropMats: /^(Interior|Floormat|Dashboard)/,
    ratio: 0.3,
    error: 0.0015,
  },
  nexia2: {
    wheelNodes: /^wheel_(front|rear)_(left|right)$/,
    keepStatic: /mattemetal|_black_/,
    dropMats: /^Black_leather$/,
    ratio: 0.15,
    error: 0.0015,
  },
};

const [id, input, output, mode] = process.argv.slice(2);
// 'far': a coarse copy for distance (topology ignored: holes cannot be seen from 60 m)
const far = mode === 'far';
const cfg = CARS[id];
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(input);
const root = doc.getRoot();
const tris = () => {
  let n = 0;
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) n += (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3;
  return Math.round(n);
};
console.log(id, 'in:', tris());

// the cabin out
for (const n of root.listNodes()) if (cfg.dropNodes?.test(n.getName())) n.dispose();
for (const m of root.listMeshes()) {
  for (const p of m.listPrimitives()) if (cfg.dropMats?.test(p.getMaterial()?.getName() ?? '')) p.dispose();
}

// the wheels on their own materials: by node (with everything under it) or by material
const wheelCopy = new Map();
const asWheel = (p) => {
  const mat = p.getMaterial();
  if (!mat || mat.getName().endsWith('__wheel') || cfg.keepStatic?.test(mat.getName())) return;
  let w = wheelCopy.get(mat);
  if (!w) {
    w = mat.clone().setName(`${mat.getName()}__wheel`);
    wheelCopy.set(mat, w);
  }
  p.setMaterial(w);
};
const under = (node, fn) => {
  node.getMesh()?.listPrimitives().forEach(fn);
  node.listChildren().forEach((ch) => under(ch, fn));
};
for (const n of root.listNodes()) if (cfg.wheelNodes?.test(n.getName())) under(n, asWheel);
if (cfg.wheelMats) for (const m of root.listMeshes()) for (const p of m.listPrimitives()) if (cfg.wheelMats.test(p.getMaterial()?.getName() ?? '')) asWheel(p);

for (const a of root.listAnimations()) a.dispose();
if (far) {
  // far away: one material for all of a wheel (fewer draws), and the small parts left out (badges,
  // screws, emblems: under a pixel at that distance), the lights kept
  const wheelMats = root.listMaterials().filter((m) => m.getName().endsWith('__wheel'));
  const tyre = wheelMats.find((m) => /tire|tyre|michelin/i.test(m.getName())) ?? wheelMats[0];
  for (const m of root.listMeshes()) {
    for (const p of m.listPrimitives()) {
      const name = p.getMaterial()?.getName() ?? '';
      if (tyre && name.endsWith('__wheel')) p.setMaterial(tyre);
      const tris = (p.getIndices()?.getCount() ?? 0) / 3;
      if (tris < 120 && !/light|lamp|glass|paint|body|main|window/i.test(name)) p.dispose();
    }
  }
}
await doc.transform(prune(), dedup(), flatten(), join({ keepNamed: false }), weld());
if (far) {
  await doc.transform(dequantize());
  for (const m of root.listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      if (!idx || idx.getCount() < 300) continue;
      const target = Math.max(60, Math.floor((idx.getCount() * cfg.ratio * 0.22) / 3) * 3);
      const [out] = MeshoptSimplifier.simplifySloppy(Uint32Array.from(idx.getArray()), pos.getArray(), 3, null, target, 0.02);
      idx.setArray(out);
    }
  }
  await doc.transform(prune(), weld());
} else {
  // positions as plain floats, so the normals below are worked out in real space
  await doc.transform(dequantize());
  await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: cfg.ratio, error: cfg.error ?? 0.006, lockBorder: false }));
  // the kept vertices still carry the full model's normals, which no longer fit the coarser
  // surface: white paint showed it as crumpled metal. Smooth normals worked out again from the
  // simplified triangles, weighted by area (a vertex split at a hard edge stays split, so the
  // panel edges stay sharp). (gltf-transform's normals() makes flat ones, which is the opposite.)
  for (const m of root.listMeshes()) for (const p of m.listPrimitives()) smoothNormals(p);
}

function smoothNormals(prim) {
  const idx = prim.getIndices();
  const pos = prim.getAttribute('POSITION');
  const nrm = prim.getAttribute('NORMAL');
  if (!idx || !pos || !nrm) return;
  const P = pos.getArray();
  const I = idx.getArray();
  const n = new Float32Array(pos.getCount() * 3);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3;
    const b = I[t + 1] * 3;
    const c = I[t + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    // the cross product's length is twice the area: an area-weighted sum
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      n[k] += fx;
      n[k + 1] += fy;
      n[k + 2] += fz;
    }
  }
  const old = nrm.getArray();
  for (let k = 0; k < n.length; k += 3) {
    const l = Math.hypot(n[k], n[k + 1], n[k + 2]);
    if (l > 1e-12) {
      n[k] /= l;
      n[k + 1] /= l;
      n[k + 2] /= l;
    } else {
      // a vertex in no triangle: keep what it had
      n[k] = old[k];
      n[k + 1] = old[k + 1];
      n[k + 2] = old[k + 2];
    }
  }
  nrm.setArray(n).setNormalized(false);
}

// textures: colour 1024, the rest 512
const colour = new Set();
for (const m of root.listMaterials()) for (const t of [m.getBaseColorTexture(), m.getEmissiveTexture()]) if (t) colour.add(t);
for (const t of root.listTextures()) {
  const buf = Buffer.from(t.getImage());
  const meta = await sharp(buf).metadata();
  const max = far ? (colour.has(t) ? 512 : 256) : colour.has(t) ? 1024 : 512;
  const w = Math.min(max, meta.width);
  const h = Math.min(max, meta.height);
  const out = await sharp(buf).toColourspace('srgb').resize(w, h, { fit: 'fill' }).webp({ quality: colour.has(t) ? 86 : 92 }).toBuffer();
  t.setImage(new Uint8Array(out)).setMimeType('image/webp');
}
doc.createExtension(EXTTextureWebP).setRequired(true);
await doc.transform(prune(), reorder({ encoder: MeshoptEncoder }), resample(), unpartition());
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(output, doc);
const wheels = root.listMaterials().filter((m) => m.getName().endsWith('__wheel')).map((m) => m.getName());
console.log(id, 'out:', tris(), 'tris,', root.listMaterials().length, 'materials; wheels:', wheels.join(', '));
