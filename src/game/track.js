// A race track as a world the ride can drive in: the road laid along a closed centre line, its
// lines and kerbs, the shoulders, concrete barriers along both sides (also what the car runs
// into), the start gantry with its lights, the grid, the light of the sky and the lamps, the haze
// and whatever the track's own scenery adds (tracks/*.js). It offers the same face as the city
// (src/ride/city.js): group, index, sky, fog, sun, reach, update(), dispose(); and a `data` for
// the corner map.
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  ShaderChunk,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CityIndex } from '../ride/collision.js';
import { AREA } from '../ride/cityData.js';
import { sampleLoop, strip, offsetLine, nearestSample } from './trackGeom.js';
import { surface } from './assets.js';
import { makeSky } from './sky.js';
import { SHADOW_ONLY } from '../scene/shadowProxy.js';

const UP = new Vector3(0, 1, 0);

/** Red and white kerb blocks, 1.2 m each, with a darker worn edge. */
function kerbTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d');
  for (let i = 0; i < 2; i++) {
    g.fillStyle = i ? '#f2f2ee' : '#c8241c';
    g.fillRect(0, i * 128, 64, 128);
  }
  // rubber laid on the inner edge, scuffs
  const grad = g.createLinearGradient(0, 0, 64, 0);
  grad.addColorStop(0, 'rgba(20,20,20,0.55)');
  grad.addColorStop(0.35, 'rgba(20,20,20,0.12)');
  grad.addColorStop(1, 'rgba(20,20,20,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 256);
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(30,30,30,${Math.random() * 0.12})`;
    g.fillRect(Math.random() * 64, Math.random() * 256, 2 + Math.random() * 10, 1 + Math.random() * 3);
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The chequered start and finish line. */
function chequerTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d');
  const n = 16;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 4; j++) {
      g.fillStyle = (i + j) % 2 ? '#111' : '#f4f4f0';
      g.fillRect((i * 256) / n, j * 16, 256 / n, 16);
    }
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The gantry's sign: the track's name and START · FINISH in white LEDs, a red rule. */
function gantrySign(name) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#050608';
  g.fillRect(0, 0, 1024, 64);
  g.fillStyle = '#ff2a1a';
  g.fillRect(0, 58, 1024, 6);
  g.font = '700 38px Barlow Condensed, Arial Narrow, sans-serif';
  g.textBaseline = 'middle';
  g.fillStyle = '#f2f4f8';
  g.textAlign = 'left';
  g.fillText(name.toUpperCase(), 24, 31);
  g.textAlign = 'right';
  g.fillText('START  ·  FINISH', 1000, 31);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Black and yellow chevrons pointing into a bend. */
function chevronTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#111215';
  g.fillRect(0, 0, 256, 128);
  g.fillStyle = '#f5c518';
  for (let i = -1; i < 4; i++) {
    const x = i * 80 + 20;
    g.beginPath();
    g.moveTo(x, 10);
    g.lineTo(x + 36, 10);
    g.lineTo(x + 76, 64);
    g.lineTo(x + 36, 118);
    g.lineTo(x, 118);
    g.lineTo(x + 40, 64);
    g.closePath();
    g.fill();
  }
  g.strokeStyle = '#f5c518';
  g.lineWidth = 6;
  g.strokeRect(3, 3, 250, 122);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/**
 * The racing line: the centre line pulled tight inside the road (a path relaxed toward the
 * midpoint of its neighbours, kept a margin inside the edges): it cuts apexes and uses the full
 * width on the way in and out, as a driver's line does.
 * @returns {Float64Array} offset from the centre line at each sample (+ left)
 */
function racingLine(c) {
  const n = c.count;
  const off = new Float64Array(n);
  const next = new Float64Array(n);
  const reach = Math.round(14 / c.step);
  for (let pass = 0; pass < 260; pass++) {
    for (let i = 0; i < n; i++) {
      const a = (i - reach + n) % n;
      const b = (i + reach) % n;
      const px = (c.x[a] + c.nx[a] * off[a] + c.x[b] + c.nx[b] * off[b]) / 2;
      const pz = (c.z[a] + c.nz[a] * off[a] + c.z[b] + c.nz[b] * off[b]) / 2;
      const o = (px - c.x[i]) * c.nx[i] + (pz - c.z[i]) * c.nz[i];
      const lim = c.w[i] / 2 - 1.6;
      next[i] = Math.max(-lim, Math.min(lim, off[i] + (o - off[i]) * 0.5));
    }
    off.set(next);
  }
  return off;
}

/**
 * The barrier's cross-section (a New Jersey concrete barrier), from its foot on the road side
 * outward: [distance out, height] in metres.
 */
const JERSEY = [
  [0, 0],
  [0, 0.075],
  [0.15, 0.33],
  [0.2, 0.81],
  [0.35, 0.81],
  [0.4, 0.33],
  [0.55, 0.075],
  [0.55, 0],
];

/** A barrier extruded along an offset line; side +1 on the left of the track, -1 on the right. */
function barrierGeometry(c, offset, side) {
  const segs = JERSEY.length - 1;
  const n = c.count + 1;
  const pos = new Float32Array(n * segs * 2 * 3);
  const nrm = new Float32Array(n * segs * 2 * 3);
  const uv = new Float32Array(n * segs * 2 * 2);
  // profile lengths for v
  const vAt = [0];
  for (let k = 1; k < JERSEY.length; k++) vAt.push(vAt[k - 1] + Math.hypot(JERSEY[k][0] - JERSEY[k - 1][0], JERSEY[k][1] - JERSEY[k - 1][1]));
  for (let r = 0; r < n; r++) {
    const i = r % c.count;
    const o = offset(i);
    const ox = c.nx[i] * side;
    const oz = c.nz[i] * side;
    const bx = c.x[i] + c.nx[i] * o;
    const bz = c.z[i] + c.nz[i] * o;
    for (let k = 0; k < segs; k++) {
      const [d0, y0] = JERSEY[k];
      const [d1, y1] = JERSEY[k + 1];
      // face normal of this facet: outward-and-up in the profile plane, turned to face away
      const ex = d1 - d0;
      const ey = y1 - y0;
      const L = Math.hypot(ex, ey) || 1;
      // the profile runs from the road side outward and back; its outward normal is (-ey, ex)
      const pnd = -ey / L;
      const pny = ex / L;
      const base = (r * segs + k) * 2;
      for (const [j, d, y] of [
        [0, d0, y0],
        [1, d1, y1],
      ]) {
        pos.set([bx + ox * d, y, bz + oz * d], (base + j) * 3);
        nrm.set([ox * pnd, pny, oz * pnd], (base + j) * 3);
        uv.set([(r * c.step) / 2.2, vAt[k + j] / 1.2], (base + j) * 2);
      }
    }
  }
  const index = [];
  for (let r = 0; r < n - 1; r++) {
    for (let k = 0; k < segs; k++) {
      const a = (r * segs + k) * 2;
      const b = ((r + 1) * segs + k) * 2;
      if (side > 0) index.push(a, a + 1, b, a + 1, b + 1, b);
      else index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nrm, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Contiguous runs of samples where a test holds (wrapping), at least `min` samples long. */
function runs(n, test, min) {
  const out = [];
  let start = -1;
  // begin from a sample where the test fails, so a run never straddles the seam
  let s0 = 0;
  while (s0 < n && test(s0)) s0++;
  for (let k = 0; k <= n; k++) {
    const i = (s0 + k) % n;
    const on = k < n && test(i);
    if (on && start < 0) start = s0 + k;
    if (!on && start >= 0) {
      if (s0 + k - start >= min) out.push([start, s0 + k - 1]);
      start = -1;
    }
  }
  return out;
}

/**
 * @param {object} o
 * @param {import('three').WebGLRenderer} o.renderer
 * @param {object} o.def the track (tracks/*.js)
 * @param {'low'|'high'} o.quality
 * @param {boolean} [o.weak]
 * @param {(f:number)=>void} [o.onProgress]
 */
export async function buildTrack({ renderer, def, quality, weak = false, onProgress }) {
  const high = quality === 'high' && !weak;
  const c = sampleLoop(def.points, 1);
  const n = c.count;
  const group = new Group();
  group.name = `track:${def.id}`;
  const disposables = [];
  const own = (x) => (disposables.push(x), x);
  const shoulder = def.shoulder ?? 2.4;
  const half = (i) => c.w[i] / 2;
  const edge = (i) => half(i) + shoulder; // the barriers' foot
  onProgress?.(0.05);

  const [asphalt, concrete] = await Promise.all([surface('asphalt_track'), surface('concrete_floor_worn_001')]);
  onProgress?.(0.2);

  // --- the road ------------------------------------------------------------------------------
  const line = racingLine(c);
  const road = strip(c, (i) => half(i), (i) => -half(i), { y: 0.02, uScale: 5, vScale: 5 });
  // the racing line at every vertex: the shader darkens the two tyre tracks along it (rubber)
  const lineAttr = new Float32Array(road.attributes.position.count);
  for (let r = 0; r < lineAttr.length / 2; r++) lineAttr[r * 2] = lineAttr[r * 2 + 1] = line[r % n] / 5;
  road.setAttribute('aLine', new BufferAttribute(lineAttr, 1));
  const roadMat = own(
    new MeshStandardMaterial({
      map: asphalt.diff,
      normalMap: asphalt.nor_gl,
      roughnessMap: asphalt.rough,
      roughness: def.roadRoughness ?? 0.82,
      color: new Color(def.roadTint ?? '#9a9a9a'),
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    }),
  );
  roadMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLine;\nvarying float vAcross;\nvarying float vLine;\nvarying vec2 vRoadW;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvAcross = uv.x;\nvLine = aLine;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvRoadW = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vAcross;
        varying float vLine;
        varying vec2 vRoadW;
        float rh( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
        float rn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( rh( i ), rh( i + vec2( 1, 0 ) ), f.x ), mix( rh( i + vec2( 0, 1 ) ), rh( i + vec2( 1, 1 ) ), f.x ), f.y ); }
        // standing water after the rain: patches laid by noise, more of them toward the edges
        // where the road's camber sends the water (0 dry .. 1 a puddle)
        float wetness() {
          float n = rn( vRoadW / 7.0 ) * 0.62 + rn( vRoadW / 2.2 + 11.0 ) * 0.38;
          float edge = mix( 0.82, 1.08, smoothstep( 3.0, 7.5, abs( vAcross * 5.0 ) ) );
          return smoothstep( 0.6, 0.7, n * edge );
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        ShaderChunk.normal_fragment_maps.replace('mapN.xy *= normalScale;', 'mapN.xy *= normalScale * ( 1.0 - 0.9 * wetness() );'),
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix( roughnessFactor, 0.05, wetness() * 0.94 );`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // two tyre tracks of laid rubber either side of the racing line (in units of 5 m)
        // (soft-edged, broken up by the asphalt's own grain so they never read as painted bands)
        float d = abs( vAcross - vLine ) * 5.0;
        float grain = texture2D( map, vMapUv * 3.7 ).g;
        float tracks = smoothstep( 0.75, 0.25, abs( d - 0.8 ) ) * ( 0.32 + 0.25 * grain ) + smoothstep( 2.4, 0.0, d ) * 0.06;
        diffuseColor.rgb *= 1.0 - tracks;
        // wet asphalt is darker
        diffuseColor.rgb *= 1.0 - 0.4 * wetness();`,
      );
  };
  roadMat.customProgramCacheKey = () => 'track-road';
  const roadMesh = new Mesh(own(road), roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'road';
  group.add(roadMesh);

  // --- lines: the edges, the dashes down the middle, the start line, the grid -------------------
  const paint = own(new MeshStandardMaterial({ color: '#e9e9e4', roughness: 0.55, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  const lines = [];
  lines.push(strip(c, (i) => half(i) - 0.45, (i) => half(i) - 0.65, { y: 0.025 }));
  lines.push(strip(c, (i) => -half(i) + 0.65, (i) => -half(i) + 0.45, { y: 0.025 }));
  const dash = 3;
  const gap = 6;
  for (let s = 0; s + dash < c.length; s += dash + gap) {
    const i0 = Math.round(s / c.step);
    const i1 = Math.round((s + dash) / c.step);
    lines.push(strip(c, () => 0.08, () => -0.08, { y: 0.025, i0, i1 }));
  }
  const startI = Math.round((def.start ?? 0) / c.step) % n;
  // grid boxes: an open "U" at each slot, two columns
  const slots = [];
  for (let k = 0; k < 12; k++) {
    const back = 10 + k * 7;
    const i = (startI - Math.round(back / c.step) + n * 4) % n;
    const side = k % 2 ? -1 : 1;
    const off = side * (half(i) * 0.42);
    slots.push({ i, off, x: c.x[i] + c.nx[i] * off, z: c.z[i] + c.nz[i] * off, heading: Math.atan2(c.tx[i], c.tz[i]) });
    // a grid slot: a bar across in front of the car and short ticks back from its ends
    const tick = Math.round(1.4 / c.step);
    lines.push(strip(c, () => off + 1.15, () => off - 1.15, { y: 0.025, i0: i, i1: i + 1 }));
    lines.push(strip(c, () => off + 1.15, () => off + 1.0, { y: 0.025, i0: (i - tick + n) % n, i1: (i - tick + n) % n + tick }));
    lines.push(strip(c, () => off - 1.0, () => off - 1.15, { y: 0.025, i0: (i - tick + n) % n, i1: (i - tick + n) % n + tick }));
  }
  const linesMesh = new Mesh(own(mergeGeometries(lines)), paint);
  lines.forEach((g) => g.dispose());
  linesMesh.receiveShadow = true;
  group.add(linesMesh);
  const chequer = own(chequerTexture());
  const startLine = new Mesh(
    own(strip(c, (i) => half(i), (i) => -half(i), { y: 0.027, i0: startI, i1: startI + 2, uScale: 1, vScale: 1 })),
    own(new MeshStandardMaterial({ map: chequer, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 })),
  );
  // the chequer runs across the road: u across (metres), so repeat it to the width
  chequer.wrapS = RepeatWrapping;
  chequer.repeat.set(1 / 16, 1);
  startLine.receiveShadow = true;
  group.add(startLine);

  // --- kerbs: on the inside of every bend tighter than 130 m, and the outside of the tightest ---
  const kerbTex = own(kerbTexture());
  const kerbMat = own(new MeshStandardMaterial({ map: kerbTex, roughness: 0.62, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  const kerbs = [];
  const tight = (i, r) => Math.abs(c.curv[i]) > 1 / r;
  for (const [a, b] of runs(n, (i) => tight(i, 130), 12)) {
    // extended a little either side, as kerbs are laid
    const i0 = a - 8;
    const i1 = b + 8;
    const mid = ((a + b) >> 1) % n;
    const inside = Math.sign(c.curv[(mid + n) % n]) || 1;
    kerbs.push(strip(c, (i) => inside * (half(i) + 0.15), (i) => inside * (half(i) - 0.95), { y: 0.04, i0: (i0 + n) % n, i1: (i0 + n) % n + (i1 - i0), uScale: 1.1, vScale: 2.4 }));
  }
  for (const [a, b] of runs(n, (i) => tight(i, 55), 8)) {
    const i0 = a - 4;
    const mid = ((a + b) >> 1) % n;
    const outside = -(Math.sign(c.curv[(mid + n) % n]) || 1);
    kerbs.push(strip(c, (i) => outside * (half(i) + 1.05), (i) => outside * (half(i) - 0.05), { y: 0.04, i0: (i0 + n) % n, i1: (i0 + n) % n + (b + 10 - i0), uScale: 1.1, vScale: 2.4 }));
  }
  if (kerbs.length) {
    const km = new Mesh(own(mergeGeometries(kerbs)), kerbMat);
    kerbs.forEach((g) => g.dispose());
    km.receiveShadow = true;
    group.add(km);
  }

  // --- shoulders: worn concrete from the road's edge to the barriers ---------------------------
  const shoulderMat = own(
    new MeshStandardMaterial({
      map: concrete.diff,
      normalMap: concrete.nor_gl,
      roughnessMap: concrete.rough,
      color: new Color('#8d8d88'),
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  for (const side of [1, -1]) {
    const sm = new Mesh(own(strip(c, (i) => side * (edge(i) + 0.6), (i) => side * (half(i) - 0.05), { y: 0.015, uScale: 4, vScale: 4 })), shoulderMat);
    sm.receiveShadow = true;
    group.add(sm);
  }
  onProgress?.(0.35);

  // --- barriers --------------------------------------------------------------------------------
  const barrierMat = own(
    new MeshStandardMaterial({
      map: concrete.diff,
      normalMap: concrete.nor_gl,
      roughnessMap: concrete.rough,
      color: new Color(def.barrierTint ?? '#b9b8b2'),
    }),
  );
  const index = new CityIndex(def.bounds);
  for (const side of [1, -1]) {
    const bm = new Mesh(own(barrierGeometry(c, (i) => side * edge(i), side)), barrierMat);
    bm.castShadow = true;
    bm.receiveShadow = true;
    bm.name = side > 0 ? 'barrier-left' : 'barrier-right';
    group.add(bm);
    // the car stops at the barrier's foot; the camera sees over it (a low edge)
    const foot = offsetLine(c, (i) => side * edge(i));
    for (let k = 0; k < foot.length / 2 - 1; k++) index.addSegment(foot[k * 2], foot[k * 2 + 1], foot[k * 2 + 2], foot[k * 2 + 3], true);
  }
  // chevron boards on top of the barriers, on the outside of the tight bends
  const chevTex = own(chevronTexture());
  const chevMat = own(new MeshStandardMaterial({ map: chevTex, roughness: 0.5, emissive: new Color('#f5c518'), emissiveMap: chevTex, emissiveIntensity: 0.06 }));
  const chevGeo = [];
  for (const [a, b] of runs(n, (i) => tight(i, 70), 10)) {
    const mid = ((a + b) >> 1) % n;
    const outside = -(Math.sign(c.curv[mid]) || 1);
    for (let k = a - 6; k <= b + 6; k += Math.round(3.2 / c.step)) {
      const i = (k + n) % n;
      const d = outside * (edge(i) + 0.27);
      const g = new BoxGeometry(1.5, 0.75, 0.06);
      // Facing the track (the box's -z face, which reads true from the track side), the arrows
      // point to the viewer's right; on a board right of the track (a left bend) that is
      // backwards, so it is turned half round in its own plane (the chevron is symmetric).
      const face = new Vector3(-c.nx[i] * outside, 0, -c.nz[i] * outside);
      const m = new Matrix4().lookAt(new Vector3(), face, UP);
      if (outside < 0) m.multiply(new Matrix4().makeRotationZ(Math.PI));
      m.setPosition(c.x[i] + c.nx[i] * d, 0.81 + 0.42, c.z[i] + c.nz[i] * d);
      g.applyMatrix4(m);
      chevGeo.push(g);
    }
  }
  if (chevGeo.length) {
    const cm = new Mesh(own(mergeGeometries(chevGeo)), chevMat);
    chevGeo.forEach((g) => g.dispose());
    cm.castShadow = true;
    group.add(cm);
  }
  // the track for "which road am I on" and the corner map
  const centre = offsetLine(c, () => 0);
  index.addRoad({ pts: Float32Array.from(centre), width: Math.max(...c.w), kind: 0, name: 0, oneway: true });
  onProgress?.(0.45);

  // --- the start gantry and its lights ---------------------------------------------------------
  const gantry = new Group();
  const gi = startI;
  const steel = own(new MeshStandardMaterial({ color: '#2b2f36', roughness: 0.45, metalness: 0.85 }));
  const span = edge(gi) * 2 + 1.4;
  const hx = c.x[gi];
  const hz = c.z[gi];
  const heading = Math.atan2(c.tx[gi], c.tz[gi]);
  gantry.position.set(hx, 0, hz);
  gantry.rotation.y = heading;
  for (const s of [1, -1]) {
    const leg = new Mesh(own(new BoxGeometry(0.7, 8.2, 0.7)), steel);
    leg.position.set((s * span) / 2, 4.1, 0);
    leg.castShadow = true;
    gantry.add(leg);
  }
  const beam = new Mesh(own(new BoxGeometry(span + 0.7, 1.4, 1.1)), steel);
  beam.position.set(0, 7.4, 0);
  beam.castShadow = true;
  gantry.add(beam);
  // a lit sign on both faces of the beam
  const signTex = own(gantrySign(def.name));
  const signMat = own(new MeshStandardMaterial({ color: '#111', map: signTex, emissive: new Color('#ffffff'), emissiveMap: signTex, emissiveIntensity: 3 }));
  for (const s of [1, -1]) {
    const sign = new Mesh(own(new PlaneGeometry(Math.min(span - 2, 16), 1.05)), signMat);
    sign.position.set(0, 7.4, s * 0.56);
    sign.rotation.y = s > 0 ? 0 : Math.PI;
    gantry.add(sign);
  }
  // the lights: five pairs on a black panel facing the grid (behind the line, -z of the gantry)
  const panel = new Mesh(own(new BoxGeometry(5.6, 1.1, 0.3)), own(new MeshStandardMaterial({ color: '#0c0d10', roughness: 0.6 })));
  panel.position.set(0, 6.0, -0.55);
  gantry.add(panel);
  const lampOff = own(new MeshStandardMaterial({ color: '#1a0605', roughness: 0.3, emissive: new Color('#ff1a0a'), emissiveIntensity: 0 }));
  const lamps = [];
  for (let k = 0; k < 5; k++) {
    const mat = lampOff.clone();
    own(mat);
    for (const row of [0.22, -0.22]) {
      const lamp = new Mesh(own(new CylinderGeometry(0.17, 0.17, 0.08, 20)), mat);
      lamp.rotation.x = Math.PI / 2;
      lamp.position.set(-2.2 + k * 1.1, 6.0 + row, -0.72);
      gantry.add(lamp);
    }
    lamps.push(mat);
  }
  group.add(gantry);
  const startLights = {
    /** n red lights on (0..5), or 'go' (green flash), or 'off' */
    set(state) {
      lamps.forEach((m, k) => {
        if (state === 'go') {
          m.emissive.set('#27ff5a');
          m.emissiveIntensity = 9;
        } else {
          m.emissive.set('#ff1a0a');
          m.emissiveIntensity = typeof state === 'number' && k < state ? 10 : 0;
        }
      });
    },
  };
  startLights.set('off');

  // --- light and air -----------------------------------------------------------------------------
  const sky = makeSky(renderer, def.sky);
  const fill = new HemisphereLight(def.light?.sky ?? '#6f86b8', def.light?.ground ?? '#2a2622', def.light?.fill ?? 1.1);
  group.add(fill);
  // a key light from high up (the floodlight masts), with shadows round the car
  const key = new DirectionalLight(def.light?.key ?? '#dfe8ff', def.light?.keyIntensity ?? 1.6);
  const keyDir = new Vector3(...(def.light?.keyDir ?? [0.35, 1, 0.25])).normalize();
  const mapSize = high ? 4096 : 2048;
  const reach = high ? 110 : 80;
  key.castShadow = true;
  key.shadow.mapSize.set(mapSize, mapSize);
  Object.assign(key.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 10, far: 520 });
  key.shadow.camera.updateProjectionMatrix();
  // the cars' merged shadow casters (shadowProxy.js) live on a layer of their own
  key.shadow.camera.layers.enable(SHADOW_ONLY);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.05;
  key.shadow.radius = 3;
  group.add(key, key.target);
  const lightRight = new Vector3().crossVectors(UP, keyDir).normalize();
  const lightUp = new Vector3().crossVectors(keyDir, lightRight).normalize();
  const texel = (reach * 2) / mapSize;
  const snapped = new Vector3();
  const fog = new Fog(new Color(def.fog?.color ?? '#2a3548'), def.fog?.near ?? 160, def.fog?.far ?? 1900);

  // --- the scenery ----------------------------------------------------------------------------
  // a grid of centre-line samples: how far a point is from the road (for placing things)
  const CELL = 24;
  const grid = new Map();
  for (let i = 0; i < n; i++) {
    const k = `${Math.floor(c.x[i] / CELL)},${Math.floor(c.z[i] / CELL)}`;
    let l = grid.get(k);
    if (!l) grid.set(k, (l = []));
    l.push(i);
  }
  /** Distance from a point to the nearest barrier foot (negative inside the track). */
  const clearance = (x, z, reachCells = 3) => {
    let best = Infinity;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let a = -reachCells; a <= reachCells; a++) {
      for (let b = -reachCells; b <= reachCells; b++) {
        const l = grid.get(`${cx + a},${cz + b}`);
        if (!l) continue;
        for (const i of l) best = Math.min(best, Math.hypot(c.x[i] - x, c.z[i] - z) - edge(i));
      }
    }
    return best;
  };
  const ctx = { renderer, group, index, c, high, weak, own, clearance, edge, half, startI, line, sky, slots };
  const scenery = (await def.build?.(ctx)) ?? {};
  onProgress?.(0.95);

  const stats = { samples: n, length: Math.round(c.length) };
  const data = {
    bounds: def.bounds,
    names: [def.name],
    spawn: { x: slots[0].x, z: slots[0].z, heading: slots[0].heading },
    roads: [{ kind: 0, width: 16, name: 0, oneway: true, pts: Float32Array.from(centre) }],
    areas: (def.mapAreas ?? []).map((a) => ({ kind: AREA[a.kind] ?? AREA.plaza, ring: Float32Array.from(a.ring) })),
    sights: [],
  };
  onProgress?.(1);
  return {
    def,
    group,
    index,
    sky,
    fog,
    sun: key,
    reach,
    stats,
    centre: c,
    line,
    slots,
    startI,
    startLights,
    data,
    nearest: (x, z, hint) => nearestSample(c, x, z, hint),
    clearance,
    half,
    edge,
    update(focus, eye, budget, dt = 1 / 60) {
      const a = Math.round(focus.dot(lightRight) / texel) * texel;
      const b = Math.round(focus.dot(lightUp) / texel) * texel;
      snapped.copy(lightRight).multiplyScalar(a).addScaledVector(lightUp, b).addScaledVector(keyDir, focus.dot(keyDir));
      key.target.position.copy(snapped);
      key.position.copy(snapped).addScaledVector(keyDir, 260);
      key.target.updateMatrixWorld();
      key.updateMatrixWorld();
      scenery.update?.(dt, eye);
      return 0;
    },
    dispose() {
      group.removeFromParent();
      scenery.dispose?.();
      for (const d of disposables) d.dispose?.();
      sky.dispose();
    },
  };
}
