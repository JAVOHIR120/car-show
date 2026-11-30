// Shipping containers: 40 ft and 20 ft boxes with corrugated walls, door ends, painted names and
// the dirt and rust of years at sea, each in its own paint (a colour per copy, many copies drawn
// at once). The relief and the roughness come from Poly Haven's "container side" (CC0); the paint,
// the rust and the doors are drawn here, light, so that every colour shows true.
import {
  BoxGeometry,
  CanvasTexture,
  Color,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  ShaderChunk,
  Vector2,
} from 'three';

export const LENGTH_40 = 12.19;
export const LENGTH_20 = 6.06;
export const HEIGHT = 2.59;
export const WIDTH = 2.44;

// container paints (sRGB), as the lines paint them
const PAINTS = ['#b3302a', '#2a5a9e', '#2e7a4c', '#c96a24', '#8b8b87', '#d6d2c6', '#6b3a2b', '#203d6b', '#c9a227', '#7a1f2a', '#3a6f7a', '#a0522d'];

let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** The long side: light paint with rust running down from the top rail and grime at the foot. */
function sideTexture(name) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#d4d3cf';
  g.fillRect(0, 0, 1024, 256);
  // rust streaks from the top rail
  for (let i = 0; i < 70; i++) {
    const x = rnd() * 1024;
    const len = 20 + rnd() * 160;
    const grad = g.createLinearGradient(0, 0, 0, len);
    grad.addColorStop(0, `rgba(110,52,22,${0.25 + rnd() * 0.35})`);
    grad.addColorStop(1, 'rgba(110,52,22,0)');
    g.fillStyle = grad;
    g.fillRect(x, 0, 1 + rnd() * 4, len);
  }
  // grime at the foot, dents and scrapes
  const foot = g.createLinearGradient(0, 256, 0, 170);
  foot.addColorStop(0, 'rgba(40,34,28,0.45)');
  foot.addColorStop(1, 'rgba(40,34,28,0)');
  g.fillStyle = foot;
  g.fillRect(0, 170, 1024, 86);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = `rgba(60,40,30,${rnd() * 0.25})`;
    g.fillRect(rnd() * 1024, rnd() * 256, 4 + rnd() * 40, 1 + rnd() * 3);
  }
  // the line's name, faded, on most boxes
  if (name) {
    g.font = '900 92px Arial Black, Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = 'rgba(250,250,248,0.9)';
    g.fillText(name, 512, 118);
  }
  // the top and bottom rails, darker
  g.fillStyle = 'rgba(30,30,30,0.35)';
  g.fillRect(0, 0, 1024, 10);
  g.fillRect(0, 246, 1024, 10);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The door end: two doors, four locking rods, the hinges and a box number. */
function doorTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#d2d1cc';
  g.fillRect(0, 0, 256, 256);
  // ribbing of the door leaves
  for (let x = 0; x < 256; x += 10) {
    g.fillStyle = x % 20 ? 'rgba(0,0,0,0.07)' : 'rgba(255,255,255,0.05)';
    g.fillRect(x, 14, 5, 228);
  }
  // the frame, the split between the doors
  g.strokeStyle = 'rgba(25,25,25,0.6)';
  g.lineWidth = 8;
  g.strokeRect(6, 6, 244, 244);
  g.fillStyle = 'rgba(20,20,20,0.7)';
  g.fillRect(126, 10, 4, 236);
  // locking rods with their handles
  for (const x of [38, 92, 164, 218]) {
    g.fillStyle = 'rgba(35,35,35,0.85)';
    g.fillRect(x - 3, 12, 6, 232);
    g.fillRect(x - 10, 120, 20, 6);
  }
  // hinges
  for (const y of [30, 90, 166, 226]) {
    g.fillRect(8, y, 12, 8);
    g.fillRect(236, y, 12, 8);
  }
  // a box number
  g.fillStyle = 'rgba(245,245,240,0.9)';
  g.font = 'bold 15px Arial, sans-serif';
  g.fillText(`KRVU ${String(100000 + Math.floor(rnd() * 899999))} ${Math.floor(rnd() * 9)}`, 140, 34);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A container box with its faces mapped: sides in metres along, ends whole, top in metres. */
function boxGeometry(length) {
  const g = new BoxGeometry(length, HEIGHT, WIDTH);
  const uv = g.attributes.uv;
  const n = g.attributes.normal;
  const p = g.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i));
    const ny = Math.abs(n.getY(i));
    if (nx > 0.5) continue; // ends: the door picture fills the face (0..1)
    if (ny > 0.5) uv.setXY(i, p.getX(i) / 3, p.getZ(i) / 3);
    // sides: the whole side picture along the box, read left to right from either side (the
    // relief's metres are taken from u in the shader)
    else uv.setXY(i, (n.getZ(i) > 0 ? 1 : -1) * (p.getX(i) / length) + 0.5, p.getY(i) / HEIGHT + 0.5);
  }
  g.translate(0, HEIGHT / 2, 0);
  return g;
}

/**
 * The container fleet: call `add` for every box, then `build`.
 * @param {{diff: import('three').Texture, nor_gl: import('three').Texture, arm: import('three').Texture}} relief
 */
export class Containers {
  constructor(relief, own) {
    this.own = own;
    this.relief = relief;
    this.list = [];
  }

  /** A box at (x, z) on level `level` (0 at y0), turned by `yaw`, 40 ft unless short. */
  add(x, z, yaw, level, short = false, y0 = 0) {
    this.list.push({ x, z, yaw, level, short, y0, paint: PAINTS[Math.floor(rnd() * PAINTS.length)], name: Math.floor(rnd() * 4) });
  }

  build(group) {
    const own = this.own;
    const names = ['KARAVAN', 'VELOX', 'NORDIKA', ''];
    // the corrugation's relief, repeating every 3.3 m along the box
    const normal = this.relief.nor_gl.clone();
    normal.wrapS = normal.wrapT = RepeatWrapping;
    normal.needsUpdate = true;
    own(normal);
    const door = own(doorTexture());
    const top = own(
      new MeshStandardMaterial({ color: '#c9c8c4', roughness: 0.75, metalness: 0.25, normalMap: this.relief.nor_gl, normalScale: new Vector2(0.6, 0.6) }),
    );
    const end = own(new MeshStandardMaterial({ map: door, roughness: 0.6, metalness: 0.3 }));
    const out = [];
    for (const short of [false, true]) {
      const geo = own(boxGeometry(short ? LENGTH_20 : LENGTH_40));
      // the relief by metres on the sides: a second set of coordinates for the normal map
      const length = short ? LENGTH_20 : LENGTH_40;
      for (let v = 0; v < names.length; v++) {
        const items = this.list.filter((c) => c.short === short && c.name === v);
        if (!items.length) continue;
        const sideMap = own(sideTexture(names[v]));
        const side = own(
          new MeshStandardMaterial({
            map: sideMap,
            normalMap: normal,
            normalScale: new Vector2(1.1, 1.1),
            roughnessMap: this.relief.arm,
            roughness: 1,
            metalness: 0.35,
          }),
        );
        // the normal map runs in metres (3.3 m a repeat) while the paint spans the whole side
        side.onBeforeCompile = (shader) => {
          shader.uniforms.uLen = { value: length };
          // the include is expanded here so its sampling can be changed
          shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uLen;')
            .replace(
              '#include <normal_fragment_maps>',
              ShaderChunk.normal_fragment_maps.replaceAll('texture2D( normalMap, vNormalMapUv )', 'texture2D( normalMap, vec2( vNormalMapUv.x * uLen / 3.3, vNormalMapUv.y * 0.8 ) )'),
            );
        };
        side.customProgramCacheKey = () => `container-side-${length}`;
        // BoxGeometry face order: +x, -x, +y, -y, +z, -z
        const mats = [end, end, top, top, side, side];
        const im = new InstancedMesh(geo, mats, items.length);
        const m = new Matrix4();
        const col = new Color();
        items.forEach((c, i) => {
          m.makeRotationY(c.yaw).setPosition(c.x, c.y0 + c.level * HEIGHT, c.z);
          im.setMatrixAt(i, m);
          // each box a little lighter or darker than its line's paint
          col.set(c.paint).multiplyScalar(0.85 + rnd() * 0.3);
          im.setColorAt(i, col);
        });
        im.castShadow = true;
        im.receiveShadow = true;
        im.computeBoundingSphere();
        im.name = `containers-${short ? 20 : 40}-${v}`;
        group.add(im);
        out.push(im);
      }
    }
    return out;
  }
}
