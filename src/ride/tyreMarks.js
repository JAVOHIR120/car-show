// What a sliding tyre leaves behind: black rubber on the asphalt and white smoke in the air.
//
// Marks: a strip on the ground behind each tyre that slides, laid one short quad at a time into
// a ring of 3000 (the oldest go when it is full). A tyre sliding sideways lays a wider mark than
// one rolling straight: across the path it shows its width times the cosine of the slip plus
// its contact length times the sine. They lie in the plane of the road, drawn after the asphalt
// and its paint (the city's flat layers: order 11, pulled forward by polygon offset).
//
// Smoke: puffs from the driven tyres when they spin or slide hard, each a soft camera-facing
// card that grows, rises a little and fades over two to three seconds.
import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  Vector3,
} from 'three';

const SEGMENTS = 3000;
const STEP = 0.3; // m between the ends of a mark's quads
const PATCH = 0.16; // m, length of a tyre's contact patch
const PUFFS = 240;
const STREAK_LENGTH = 1.6; // m of road per repeat of the streak picture

/**
 * The rubber a sliding tyre leaves: streaks along the path from the tread's ribs and grooves,
 * heavier in the middle of the contact patch, frayed at the edges, a little patchy along. 64
 * across (u: the width of the mark), 64 along (v), repeating along. Alpha in the green channel.
 */
function streakTexture() {
  const W = 64;
  const H = 64;
  const rand = rng(3);
  // the ribs: bands across the width, each its own weight
  const across = new Float32Array(W);
  let i = 0;
  while (i < W) {
    const w = 2 + Math.floor(rand() * 6);
    const k = 0.45 + rand() * 0.55;
    for (let j = 0; j < w && i < W; j++, i++) across[i] = k;
  }
  const along = Array.from({ length: 9 }, () => 0.7 + rand() * 0.3);
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const t = (y / H) * 8;
    const n = Math.floor(t);
    const f = t - n;
    const patch = along[n] + (along[(n + 1) % 8] - along[n]) * f * f * (3 - 2 * f);
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W;
      const edge = Math.min(1, Math.min(u, 1 - u) / 0.14);
      const a = Math.max(0, Math.min(1, across[x] * patch * edge * (0.85 + 0.15 * rand())));
      const k = (y * W + x) * 4;
      data[k] = data[k + 1] = data[k + 2] = Math.round(255 * a);
      data[k + 3] = 255;
    }
  }
  const tex = new DataTexture(data, W, H, RGBAFormat);
  tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Seeded random, so the puff texture is the same every time. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A puff of smoke: value noise in a few octaves under a soft round falloff (alpha), 128 px. */
function puffTexture() {
  const N = 128;
  const G = 16;
  const rand = rng(7);
  const grid = Array.from({ length: (G + 1) * (G + 1) }, rand);
  const at = (x, y) => grid[(y % G) * (G + 1) + (x % G)];
  const noise = (u, v) => {
    const x = Math.floor(u);
    const y = Math.floor(v);
    const fx = u - x;
    const fy = v - y;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const a = at(x, y) + (at(x + 1, y) - at(x, y)) * sx;
    const b = at(x, y + 1) + (at(x + 1, y + 1) - at(x, y + 1)) * sx;
    return a + (b - a) * sy;
  };
  const data = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const u = (i + 0.5) / N;
      const v = (j + 0.5) / N;
      let n = 0;
      let amp = 0.5;
      let f = 3;
      for (let o = 0; o < 4; o++) {
        n += amp * noise(u * f + o * 5.3, v * f + o * 3.1);
        amp *= 0.5;
        f *= 2;
      }
      const r = Math.hypot(u - 0.5, v - 0.5) * 2; // 0 at the centre, 1 at the edge of the card
      const fall = Math.max(0, 1 - r);
      const edge = fall * fall * (3 - 2 * fall);
      const a = Math.min(1, Math.max(0, edge * (0.35 + 1.1 * n) - 0.08));
      const k = (j * N + i) * 4;
      data[k] = data[k + 1] = data[k + 2] = Math.round(255 * Math.min(1, 0.55 + 0.6 * n));
      data[k + 3] = Math.round(255 * a);
    }
  }
  const tex = new DataTexture(data, N, N, RGBAFormat);
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const SMOKE_VERTEX = /* glsl */ `
attribute vec4 aCentre; // xyz, size (m)
attribute vec4 aLook; // alpha, turn (rad), unused, unused
varying vec2 vUv;
varying float vAlpha;
varying float vUp;
void main() {
  vec4 mv = modelViewMatrix * vec4( aCentre.xyz, 1.0 );
  float c = cos( aLook.y );
  float s = sin( aLook.y );
  vec2 p = mat2( c, s, -s, c ) * position.xy;
  mv.xy += p * aCentre.w;
  vUv = uv;
  vAlpha = aLook.x;
  vUp = p.y + 0.5; // 0 at the bottom of the card on screen, 1 at the top
  gl_Position = projectionMatrix * mv;
}
`;

const SMOKE_FRAGMENT = /* glsl */ `
uniform sampler2D uPuff;
uniform vec3 uLit;
uniform vec3 uShade;
varying vec2 vUv;
varying float vAlpha;
varying float vUp;
void main() {
  vec4 t = texture2D( uPuff, vUv );
  float a = t.a * vAlpha;
  if ( a < 0.003 ) discard;
  // lit by the sun from above, by the blue sky below; the noise gives it body
  vec3 col = mix( uShade, uLit, clamp( 0.25 + 0.55 * vUp + 0.35 * ( t.r - 0.6 ), 0.0, 1.0 ) );
  gl_FragColor = vec4( col, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class TyreMarks {
  constructor(parent) {
    // --- marks
    const geo = new BufferGeometry();
    this._pos = new Float32Array(SEGMENTS * 12);
    this._col = new Float32Array(SEGMENTS * 16);
    const normal = new Float32Array(SEGMENTS * 12);
    this._uv = new Float32Array(SEGMENTS * 8);
    for (let i = 1; i < normal.length; i += 3) normal[i] = 1;
    const index = new Uint16Array(SEGMENTS * 6);
    for (let s = 0; s < SEGMENTS; s++) {
      const v = s * 4;
      index.set([v, v + 1, v + 2, v, v + 2, v + 3], s * 6);
    }
    geo.setAttribute('position', new BufferAttribute(this._pos, 3));
    geo.setAttribute('normal', new BufferAttribute(normal, 3));
    geo.setAttribute('color', new BufferAttribute(this._col, 4));
    geo.setAttribute('uv', new BufferAttribute(this._uv, 2));
    this._streaks = streakTexture();
    geo.setIndex(new BufferAttribute(index, 1));
    geo.setDrawRange(0, 0);
    this.marks = new Mesh(
      geo,
      new MeshStandardMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -11,
        polygonOffsetUnits: -22,
        roughness: 0.62,
        alphaMap: this._streaks,
        side: DoubleSide,
      }),
    );
    this.marks.name = 'tyre-marks';
    this.marks.renderOrder = 11;
    this.marks.frustumCulled = false;
    this.marks.receiveShadow = true;
    this._count = 0;

    // --- smoke
    const card = new PlaneGeometry(1, 1);
    const sg = new InstancedBufferGeometry();
    sg.index = card.index;
    sg.setAttribute('position', card.attributes.position);
    sg.setAttribute('uv', card.attributes.uv);
    this._centre = new Float32Array(PUFFS * 4);
    this._look = new Float32Array(PUFFS * 4);
    sg.setAttribute('aCentre', new InstancedBufferAttribute(this._centre, 4));
    sg.setAttribute('aLook', new InstancedBufferAttribute(this._look, 4));
    sg.instanceCount = 0;
    this._puffTex = puffTexture();
    this.smoke = new Mesh(
      sg,
      new ShaderMaterial({
        vertexShader: SMOKE_VERTEX,
        fragmentShader: SMOKE_FRAGMENT,
        uniforms: {
          uPuff: { value: this._puffTex },
          uLit: { value: new Vector3(1.05, 1.03, 1.0) },
          uShade: { value: new Vector3(0.5, 0.53, 0.58) },
        },
        transparent: true,
        depthWrite: false,
      }),
    );
    this.smoke.name = 'tyre-smoke';
    this.smoke.renderOrder = 20;
    this.smoke.frustumCulled = false;
    this._puffs = Array.from({ length: PUFFS }, () => ({ live: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, life: 1, s0: 0.5, grow: 2, a0: 0.3, turn: 0, spin: 0 }));
    this._next = 0;
    this._rand = rng(11);

    this.tracks = [];
    this.width = 0.24;
    parent.add(this.marks, this.smoke);
  }

  /** The car's tyres: where they sit on it (its own frame: +Z forward, +X left), how wide. */
  setCar(car) {
    this.width = car.config?.tyreWidth ?? 0.24;
    this.tracks = car.wheels.map((w) => ({
      x: w.pivot.position.x,
      z: w.pivot.position.z,
      front: w.front,
      driven: w.driven,
      on: false,
      px: 0,
      pz: 0,
      lx: 0,
      lz: 0,
      rx: 0,
      rz: 0,
      a: 0,
      emit: 0,
      dist: 0,
    }));
  }

  /** The car was put somewhere else: no mark joins across the jump, the smoke goes. */
  cut() {
    for (const t of this.tracks) t.on = false;
    for (const p of this._puffs) p.live = false;
    this.smoke.geometry.instanceCount = 0;
  }

  /**
   * @param {number} dt
   * @param {import('./vehicle.js').Vehicle} v
   * @param {number} speed m/s along the car
   * @param {number} spin m/s the driven tyres turn faster than the road
   */
  update(dt, v, speed, spin) {
    const fx = Math.sin(v.heading);
    const fz = Math.cos(v.heading);
    const lx = fz;
    const lz = -fx;
    // the car's velocity over the ground
    const side = v.sideways ? v.sideways(speed) : v.vy;
    const gx = fx * speed * Math.cos(v.slide ?? 0) + lx * side;
    const gz = fz * speed * Math.cos(v.slide ?? 0) + lz * side;
    const spinning = Math.min(1, spin / 5);
    for (const t of this.tracks) {
      const wx = v.x + lx * t.x + fx * t.z;
      const wz = v.z + lz * t.x + fz * t.z;
      // how hard this tyre slides
      let k = t.front ? v.frontSlide : v.rearSlide;
      if (t.driven) k = Math.max(k, spinning);
      if (Math.abs(speed) < 0.6 && spinning < 0.2) k = 0;
      this._lay(t, wx, wz, k, v.heading);
      // Smoke: rubber burns where a tyre scrubs fast over the road, spinning or sliding. A road
      // car's drift makes a thin haze; a long burnout, a cloud.
      const scrub = t.driven ? Math.hypot(spin, t.front ? 0 : v.slideSpeed) : t.front ? 0 : v.slideSpeed;
      const s = Math.min(1, Math.max(0, (scrub - 3) / 9)) * (t.front ? v.frontSlide : Math.max(v.rearSlide, spinning));
      if (s > 0.02) {
        t.emit += dt * 18 * s;
        while (t.emit >= 1) {
          t.emit -= 1;
          this._puff(wx, wz, gx, gz, s);
        }
      } else {
        t.emit = 0;
      }
    }
    this._smoke(dt);
  }

  _lay(t, wx, wz, k, heading) {
    if (k < 0.12) {
      t.on = false;
      return;
    }
    const a = Math.min(0.88, 0.3 + 0.62 * k);
    if (!t.on) {
      t.on = true;
      t.px = wx;
      t.pz = wz;
      t.a = 0;
      t.lx = Number.NaN;
      return;
    }
    const dx = wx - t.px;
    const dz = wz - t.pz;
    const d = Math.hypot(dx, dz);
    if (d > 4) {
      // a jump, not a slide
      t.px = wx;
      t.pz = wz;
      t.lx = Number.NaN;
      return;
    }
    if (d < STEP) return;
    // across the path: the tyre's width times the cosine of its slip, its patch times the sine
    const ux = dx / d;
    const uz = dz / d;
    const cos = Math.abs(ux * Math.sin(heading) + uz * Math.cos(heading));
    const half = 0.5 * (this.width * cos + PATCH * Math.sqrt(Math.max(0, 1 - cos * cos)));
    const nx = -uz * half;
    const nz = ux * half;
    if (Number.isNaN(t.lx)) {
      t.lx = t.px + nx;
      t.lz = t.pz + nz;
      t.rx = t.px - nx;
      t.rz = t.pz - nz;
    }
    const slot = this._count % SEGMENTS;
    const p = this._pos;
    const o = slot * 12;
    p[o] = t.lx;
    p[o + 1] = 0;
    p[o + 2] = t.lz;
    p[o + 3] = t.rx;
    p[o + 4] = 0;
    p[o + 5] = t.rz;
    p[o + 6] = wx - nx;
    p[o + 7] = 0;
    p[o + 8] = wz - nz;
    p[o + 9] = wx + nx;
    p[o + 10] = 0;
    p[o + 11] = wz + nz;
    const uv = this._uv;
    const g = slot * 8;
    const v0 = t.dist / STREAK_LENGTH;
    t.dist = (t.dist + d) % (STREAK_LENGTH * 64);
    const v1 = v0 + d / STREAK_LENGTH;
    uv[g] = 0;
    uv[g + 1] = v0;
    uv[g + 2] = 1;
    uv[g + 3] = v0;
    uv[g + 4] = 1;
    uv[g + 5] = v1;
    uv[g + 6] = 0;
    uv[g + 7] = v1;
    const c = this._col;
    const q = slot * 16;
    // worn rubber is a warm near black
    for (let i = 0; i < 4; i++) {
      c[q + i * 4] = 0.018;
      c[q + i * 4 + 1] = 0.017;
      c[q + i * 4 + 2] = 0.016;
      c[q + i * 4 + 3] = i < 2 ? t.a : a;
    }
    const geo = this.marks.geometry;
    geo.attributes.position.addUpdateRange(o, 12);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.addUpdateRange(q, 16);
    geo.attributes.color.needsUpdate = true;
    geo.attributes.uv.addUpdateRange(g, 8);
    geo.attributes.uv.needsUpdate = true;
    this._count++;
    geo.setDrawRange(0, Math.min(this._count, SEGMENTS) * 6);
    t.px = wx;
    t.pz = wz;
    t.lx = wx + nx;
    t.lz = wz + nz;
    t.rx = wx - nx;
    t.rz = wz - nz;
    t.a = a;
  }

  _puff(wx, wz, gx, gz, s) {
    const r = this._rand;
    const p = this._puffs[this._next];
    this._next = (this._next + 1) % PUFFS;
    p.live = true;
    p.x = wx + (r() - 0.5) * 0.3;
    p.y = 0.22;
    p.z = wz + (r() - 0.5) * 0.3;
    // dragged a little by the car, thrown out by the tyre, rising
    p.vx = gx * 0.22 + (r() - 0.5) * 1.4;
    p.vz = gz * 0.22 + (r() - 0.5) * 1.4;
    p.vy = 0.35 + r() * 0.4;
    p.t = 0;
    p.life = 1.9 + r() * 1.2;
    p.s0 = 0.55 + r() * 0.35;
    p.grow = 2.3 + r() * 1.2;
    p.a0 = (0.07 + 0.22 * s) * (0.75 + r() * 0.5);
    p.turn = r() * Math.PI * 2;
    p.spin = (r() - 0.5) * 0.8;
  }

  _smoke(dt) {
    const c = this._centre;
    const l = this._look;
    let n = 0;
    const drag = Math.exp(-dt * 1.6);
    for (const p of this._puffs) {
      if (!p.live) continue;
      p.t += dt;
      if (p.t >= p.life) {
        p.live = false;
        continue;
      }
      p.vx *= drag;
      p.vz *= drag;
      p.vy = p.vy * drag + 0.18 * dt; // warm air: a slow rise
      p.x += (p.vx + 0.35) * dt; // and a light breeze
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.turn += p.spin * dt;
      const size = p.s0 + p.grow * Math.sqrt(p.t);
      const f = p.t / p.life;
      const alpha = p.a0 * Math.min(1, p.t / 0.12) * Math.pow(1 - f, 1.5);
      const o = n * 4;
      c[o] = p.x;
      c[o + 1] = Math.max(p.y, size * 0.36); // the card's lower edge stays out of the road
      c[o + 2] = p.z;
      c[o + 3] = size;
      l[o] = alpha;
      l[o + 1] = p.turn;
      n++;
    }
    const geo = this.smoke.geometry;
    geo.instanceCount = n;
    if (n) {
      geo.attributes.aCentre.needsUpdate = true;
      geo.attributes.aLook.needsUpdate = true;
    }
  }

  dispose() {
    this.marks.removeFromParent();
    this.smoke.removeFromParent();
    this.marks.geometry.dispose();
    this.marks.material.dispose();
    this.smoke.geometry.dispose();
    this.smoke.material.dispose();
    this._puffTex.dispose();
    this._streaks.dispose();
  }
}
