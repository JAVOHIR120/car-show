// What is inside a .glb, without loading its geometry: reads only the JSON chunk.
// usage: node tools/city/glb-info.mjs <file.glb>
import { openSync, readSync, closeSync, statSync } from 'node:fs';

const file = process.argv[2];
const fd = openSync(file, 'r');
const head = Buffer.alloc(20);
readSync(fd, head, 0, 20, 0);
if (head.readUInt32LE(0) !== 0x46546c67) throw new Error('not a glb');
const jsonLen = head.readUInt32LE(12);
const jsonBuf = Buffer.alloc(jsonLen);
readSync(fd, jsonBuf, 0, jsonLen, 20);
closeSync(fd);
const g = JSON.parse(jsonBuf.toString('utf8'));

let tris = 0;
let verts = 0;
const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
const prims = [];
for (const m of g.meshes ?? []) {
  for (const p of m.primitives) {
    const pos = g.accessors[p.attributes.POSITION];
    const idx = p.indices !== undefined ? g.accessors[p.indices] : null;
    const t = (idx ? idx.count : pos.count) / 3;
    tris += t;
    verts += pos.count;
    prims.push({ mesh: m.name, tris: Math.round(t), verts: pos.count, material: p.material, attrs: Object.keys(p.attributes).join(',') });
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], pos.min[k]);
      max[k] = Math.max(max[k], pos.max[k]);
    }
  }
}
const mb = (n) => (n / 1048576).toFixed(1);
console.log(`file            ${mb(statSync(file).size)} MB, generator: ${g.asset?.generator ?? '?'}`);
console.log(`extensions      ${(g.extensionsUsed ?? []).join(', ') || 'none'}`);
console.log(`scenes/nodes    ${g.scenes?.length ?? 0} / ${g.nodes?.length ?? 0}`);
console.log(`meshes/prims    ${g.meshes?.length ?? 0} / ${prims.length}; triangles ${Math.round(tris)}; vertices ${verts}`);
console.log(`local bounds    min ${min.map((v) => v.toFixed(2))}  max ${max.map((v) => v.toFixed(2))}  size ${max.map((v, k) => (v - min[k]).toFixed(2))}`);
console.log(`materials       ${g.materials?.length ?? 0}; textures ${g.textures?.length ?? 0}; images ${g.images?.length ?? 0}`);
let imgBytes = 0;
for (const [i, im] of (g.images ?? []).entries()) {
  const bv = g.bufferViews[im.bufferView];
  imgBytes += bv?.byteLength ?? 0;
  if (i < 12) console.log(`  image ${i}       ${im.mimeType} ${mb(bv?.byteLength ?? 0)} MB ${im.name ?? ''}`);
}
console.log(`images total    ${mb(imgBytes)} MB; geometry and the rest ${mb(statSync(file).size - imgBytes)} MB`);
for (const n of (g.nodes ?? []).filter((n) => n.matrix || n.scale || n.rotation || n.translation).slice(0, 8)) {
  console.log(`  node "${n.name}" ${n.matrix ? 'matrix ' + n.matrix.map((v) => +v.toFixed(4)).join(' ') : ''}${n.scale ? ' scale ' + n.scale : ''}${n.rotation ? ' rot ' + n.rotation.map((v) => +v.toFixed(4)) : ''}${n.translation ? ' pos ' + n.translation.map((v) => +v.toFixed(2)) : ''}`);
}
for (const p of prims.slice(0, 12)) console.log(`  prim          ${p.tris} tris, ${p.verts} verts, material ${p.material}, ${p.attrs}`);
for (const [i, m] of (g.materials ?? []).slice(0, 6).entries()) {
  const pbr = m.pbrMetallicRoughness ?? {};
  console.log(`  material ${i}    ${m.name ?? ''} base ${pbr.baseColorTexture ? 'tex' + pbr.baseColorTexture.index : JSON.stringify(pbr.baseColorFactor)} rough ${pbr.roughnessFactor} metal ${pbr.metallicFactor}${m.normalTexture ? ' normal' : ''}${m.doubleSided ? ' doubleSided' : ''}${m.extensions ? ' ext ' + Object.keys(m.extensions) : ''}`);
}
