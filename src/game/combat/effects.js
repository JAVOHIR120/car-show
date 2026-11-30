// The fights' fire and smoke: particles drawn from downloaded pictures (vfx.json: Unity Labs
// flipbooks of real-looking explosions, fire and smoke; Kenney's sparks, arcs and glows, all CC0).
// One layer per picture: every live particle of it is one instance of a quad turned to the camera
// (or laid flat on the road), its frame of the flipbook chosen by its age. A layer is one draw.
import {
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  TextureLoader,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from 'three';
import { assetUrl, withRetry } from '../../assetUrl.js';
import VFX from './vfx.json';

const loader = new TextureLoader();

const VERT = /* glsl */ `
  attribute vec3 aOffset;
  attribute vec4 aData; // size, rotation, frame, alpha
  attribute vec3 aTint;
  uniform float uFlat;
  varying vec2 vUv;
  varying float vFrame;
  varying float vAlpha;
  varying vec3 vTint;
  varying float vY;
  #include <common>
  #include <fog_pars_vertex>
  void main() {
    float s = aData.x;
    float r = aData.y;
    vec2 p = position.xy * s;
    vec2 q = vec2( p.x * cos( r ) - p.y * sin( r ), p.x * sin( r ) + p.y * cos( r ) );
    vec3 right = vec3( viewMatrix[ 0 ][ 0 ], viewMatrix[ 1 ][ 0 ], viewMatrix[ 2 ][ 0 ] );
    vec3 up = vec3( viewMatrix[ 0 ][ 1 ], viewMatrix[ 1 ][ 1 ], viewMatrix[ 2 ][ 1 ] );
    // flat ones lie on the road (a ring of smoke, a scorch)
    right = mix( right, vec3( 1.0, 0.0, 0.0 ), uFlat );
    up = mix( up, vec3( 0.0, 0.0, -1.0 ), uFlat );
    vec3 world = aOffset + right * q.x + up * q.y;
    vY = world.y;
    vec4 mvPosition = viewMatrix * vec4( world, 1.0 );
    gl_Position = projectionMatrix * mvPosition;
    vUv = uv;
    vFrame = aData.z;
    vAlpha = aData.w;
    vTint = aTint;
    #include <fog_vertex>
  }
`;

const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec2 uGrid; // columns, rows
  uniform float uAdditive;
  varying vec2 vUv;
  varying float vFrame;
  varying float vAlpha;
  varying vec3 vTint;
  varying float vY;
  uniform float uSoft;
  #include <common>
  #include <fog_pars_fragment>
  vec4 frameAt( float f ) {
    float n = uGrid.x * uGrid.y;
    f = clamp( f, 0.0, n - 1.0 );
    float col = mod( f, uGrid.x );
    float row = floor( f / uGrid.x );
    vec2 cell = vec2( col, uGrid.y - 1.0 - row );
    return texture2D( uMap, ( cell + vUv ) / uGrid );
  }
  void main() {
    // two neighbouring frames blended, so a slow flipbook does not step
    float f0 = floor( vFrame );
    vec4 a = frameAt( f0 );
    vec4 b = frameAt( f0 + 1.0 );
    vec4 t = mix( a, b, fract( vFrame ) );
    // the additive pictures are white on black: their brightness is their coverage
    float cover = mix( t.a, max( t.r, max( t.g, t.b ) ) * t.a, uAdditive );
    // where a picture meets the road it fades instead of being cut in a hard line
    float ground = uSoft > 0.0 ? smoothstep( 0.0, uSoft, vY ) : 1.0;
    gl_FragColor = vec4( t.rgb * vTint, cover * vAlpha * ground );
    if ( gl_FragColor.a < 0.003 ) discard;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** One picture's particles. */
class Layer {
  constructor(texture, { cols, rows, additive, flat = false, max = 256 }) {
    this.cols = cols;
    this.rows = rows;
    this.frames = cols * rows;
    this.additive = additive;
    this.max = max;
    this.items = [];
    const quad = new PlaneGeometry(1, 1);
    const g = new InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('uv', quad.attributes.uv);
    this.aOffset = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    this.aData = new InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(DynamicDrawUsage);
    this.aTint = new InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(DynamicDrawUsage);
    g.setAttribute('aOffset', this.aOffset);
    g.setAttribute('aData', this.aData);
    g.setAttribute('aTint', this.aTint);
    g.instanceCount = 0;
    this.geometry = g;
    this.material = new ShaderMaterial({
      uniforms: UniformsUtils.merge([UniformsLib.fog, { uMap: { value: null }, uGrid: { value: [cols, rows] }, uFlat: { value: flat ? 1 : 0 }, uAdditive: { value: additive ? 1 : 0 }, uSoft: { value: flat ? 0 : 0.7 } }]),
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      fog: true,
    });
    this.material.uniforms.uMap.value = texture;
    this.mesh = new Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 24 : 23;
  }

  add(p) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push(p);
    return p;
  }

  update(dt, eye, camera) {
    const list = this.items;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life || p.dead) {
        list.splice(i, 1);
        continue;
      }
      p.vy -= (p.gravity ?? 0) * dt;
      const k = Math.exp(-(p.drag ?? 0) * dt);
      p.vx *= k;
      p.vy *= k;
      p.vz *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.floor !== undefined && p.y < p.floor) {
        p.y = p.floor;
        p.vy = -p.vy * 0.3;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }
      p.rot += (p.spin ?? 0) * dt;
      p.follow?.(p);
      // a streak lies along its motion on the screen: the world direction projected
      if (p.align && camera) {
        _a.set(p.x, p.y, p.z).project(camera);
        _b.set(p.x + p.align.x, p.y, p.z + p.align.z).project(camera);
        p.rot = Math.atan2(_b.y - _a.y, (_b.x - _a.x) * (camera.aspect ?? 1)) - Math.PI / 2;
      }
    }
    // the smoke drawn far to near, so the near puffs cover the far ones
    if (!this.additive && eye) {
      for (const p of list) p.d = (p.x - eye.x) ** 2 + (p.y - eye.y) ** 2 + (p.z - eye.z) ** 2;
      list.sort((a, b) => b.d - a.d);
    }
    const o = this.aOffset.array;
    const d = this.aData.array;
    const t = this.aTint.array;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const u = p.age / p.life;
      const size = p.size0 + (p.size1 - p.size0) * (1 - (1 - u) ** (p.grow ?? 2));
      // fade in fast, out over the last part
      const fin = Math.min(1, p.age / (p.fadeIn ?? 0.04));
      const fout = Math.min(1, (1 - u) / (p.fadeOut ?? 0.4));
      o[i * 3] = p.x;
      o[i * 3 + 1] = p.y;
      o[i * 3 + 2] = p.z;
      d[i * 4] = size;
      d[i * 4 + 1] = p.rot;
      d[i * 4 + 2] = p.frame0 !== undefined ? p.frame0 : u * (this.frames - 1) * (p.play ?? 1);
      d[i * 4 + 3] = p.alpha * fin * fout;
      const b = p.bright ?? 1;
      t[i * 3] = p.tint.r * b;
      t[i * 3 + 1] = p.tint.g * b;
      t[i * 3 + 2] = p.tint.b * b;
    }
    this.geometry.instanceCount = list.length;
    // an empty layer is still a draw call (with no instances): out of the frame until it has some
    this.mesh.visible = list.length > 0;
    this.aOffset.needsUpdate = this.aData.needsUpdate = this.aTint.needsUpdate = true;
    this.aOffset.clearUpdateRanges();
    this.aData.clearUpdateRanges();
    this.aTint.clearUpdateRanges();
    if (list.length) {
      this.aOffset.addUpdateRange(0, list.length * 3);
      this.aData.addUpdateRange(0, list.length * 4);
      this.aTint.addUpdateRange(0, list.length * 3);
    }
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}

const WHITE = new Color(1, 1, 1);
const _a = new Vector3();
const _b = new Vector3();
const rand = (a, b) => a + Math.random() * (b - a);

/** All the layers, and the recipes the fights use: explosions, sparks, trails, rings, fire. */
export class Effects {
  constructor(group) {
    this.group = group;
    this.layers = {};
    this.textures = [];
  }

  async load() {
    const spec = {
      explosion: { additive: false, max: 64 },
      explosion_b: { additive: false, max: 64 },
      fireball: { additive: true, max: 96 },
      flame: { additive: true, max: 64 },
      smoke: { additive: false, max: 200 },
      blacksmoke: { additive: false, max: 220 },
      puff: { additive: false, max: 320 },
      disc: { additive: false, flat: true, max: 16 },
      arc: { additive: true, max: 96 },
      arc_b: { additive: true, max: 96 },
      streak: { additive: true, max: 64 },
      burst: { additive: true, max: 64 },
      flare: { additive: true, max: 128 },
      glow: { additive: true, max: 256 },
      ring: { additive: true, flat: true, max: 32 },
      spark: { additive: true, max: 400 },
      muzzle: { additive: true, max: 32 },
    };
    await Promise.all(
      Object.entries(spec).map(async ([id, o]) => {
        const v = VFX[id];
        const tex = await withRetry(() => loader.loadAsync(assetUrl(`game/vfx/${v.file}`)));
        tex.colorSpace = SRGBColorSpace;
        tex.anisotropy = 4;
        this.textures.push(tex);
        const layer = new Layer(tex, { cols: v.cols, rows: v.rows, ...o });
        this.layers[id] = layer;
        this.group.add(layer.mesh);
      }),
    );
  }

  /** A particle in a layer (fields as Layer.update reads them). */
  spawn(layer, p) {
    const l = this.layers[layer];
    if (!l) return null;
    return l.add({ vx: 0, vy: 0, vz: 0, rot: Math.random() * Math.PI * 2, age: 0, alpha: 1, tint: WHITE, ...p });
  }

  update(dt, camera) {
    this.eye = camera.position;
    for (const l of Object.values(this.layers)) l.update(dt, camera.position, camera);
  }

  // --- recipes ----------------------------------------------------------------------------------

  /** A blast: the fireball and its smoke, a flash, sparks and bits thrown out, smoke left behind. */
  explosion(x, y, z, size = 1) {
    const s = size;
    // close to the eye the flash is held back, or it fills the screen white
    const eye = this.eye;
    const d = eye ? Math.hypot(x - eye.x, z - eye.z) : 50;
    // (a flash of fire colour, not white: stacked additive near-white layers burn out to a milky
    // haze once the bloom picks them up)
    const near = Math.min(1, Math.max(0.3, (d - 4) / 30));
    this.spawn(Math.random() < 0.5 ? 'explosion' : 'explosion_b', { x, y: y + 1.2 * s, z, life: 1.5, size0: 4.5 * s, size1: 11 * s, grow: 3, bright: 1.7, fadeOut: 0.35, vy: 1.2 });
    this.spawn('burst', { x, y: y + 1.0 * s, z, life: 0.2, size0: 3.5 * s, size1: 7 * s, bright: 1.6 * near, tint: new Color('#ffbe6e') });
    this.spawn('glow', { x, y: y + 1.5 * s, z, life: 0.45, size0: 8 * s, size1: 11 * s, bright: 0.75 * near, alpha: 0.8, tint: new Color('#ff8428'), fadeOut: 0.9 });
    this.spawn('ring', { x, y: y + 0.15, z, life: 0.6, size0: 3 * s, size1: 18 * s, bright: 1.6, alpha: 0.7, tint: new Color('#ffb070'), fadeOut: 0.8, rot: 0 });
    for (let i = 0; i < 46 * s; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = rand(4, 16);
      const out = rand(6, 24);
      this.spawn('spark', { x, y: y + 0.8, z, vx: Math.cos(a) * out, vy: up, vz: Math.sin(a) * out, gravity: 18, drag: 1.4, life: rand(0.5, 1.3), size0: rand(0.35, 0.7), size1: 0.1, bright: 4, tint: new Color('#ffc078'), floor: 0.05 });
    }
    for (let i = 0; i < 4 * s; i++) {
      this.spawn('blacksmoke', { x: x + rand(-1.5, 1.5) * s, y: y + rand(1.2, 2.6) * s, z: z + rand(-1.5, 1.5) * s, vy: rand(2, 3.6), vx: rand(-1, 1), vz: rand(-1, 1), drag: 0.6, life: rand(2.6, 4), size0: 2.4 * s, size1: 6.5 * s, alpha: 0.55, frame0: Math.floor(Math.random() * 25), spin: rand(-0.3, 0.3), fadeIn: 0.4, fadeOut: 0.6, delay: 0 });
    }
  }

  /** Metal on metal: a fan of sparks from the point of contact, along the cars' slide. */
  sparks(x, y, z, vx, vz, n = 24) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(2, 8);
      this.spawn('spark', { x, y, z, vx: vx * 0.6 + Math.cos(a) * r, vy: rand(1, 6), vz: vz * 0.6 + Math.sin(a) * r, gravity: 14, drag: 1.8, life: rand(0.25, 0.7), size0: rand(0.25, 0.45), size1: 0.05, bright: 4, tint: new Color('#ffd49a'), floor: 0.04 });
    }
    this.spawn('burst', { x, y, z, life: 0.12, size0: 1.6, size1: 3, bright: 3, tint: new Color('#ffe0b0') });
  }

  /** An electric hit: crackling arcs, a white flash, a few blue sparks. */
  zap(x, y, z, scale = 1) {
    for (let i = 0; i < 6; i++) {
      this.spawn(Math.random() < 0.5 ? 'arc' : 'arc_b', { x: x + rand(-0.6, 0.6), y: y + rand(-0.2, 0.8), z: z + rand(-0.6, 0.6), life: rand(0.12, 0.3), size0: 2.6 * scale, size1: 3.4 * scale, bright: 4, tint: new Color('#9fd2ff'), fadeIn: 0.01 });
    }
    this.spawn('glow', { x, y: y + 0.6, z, life: 0.35, size0: 7 * scale, size1: 10 * scale, bright: 3, tint: new Color('#7cc4ff') });
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      this.spawn('spark', { x, y: y + 0.6, z, vx: Math.cos(a) * rand(3, 10), vy: rand(1, 6), vz: Math.sin(a) * rand(3, 10), gravity: 10, drag: 2, life: rand(0.2, 0.5), size0: 0.35, size1: 0.05, bright: 4, tint: new Color('#bfe4ff') });
    }
  }

  /** The shockwave: a disc of smoke racing out over the road, a bright ring, arcs. */
  shockwave(x, z, radius) {
    this.spawn('disc', { x, y: 0.2, z, life: 1.1, size0: 4, size1: radius * 2.6, grow: 4, alpha: 0.75, rot: Math.random() * 6, tint: new Color('#c8d8ff'), fadeOut: 0.6 });
    this.spawn('ring', { x, y: 0.3, z, life: 0.45, size0: 3, size1: radius * 2.4, grow: 3, bright: 3, alpha: 0.9, tint: new Color('#8fc8ff'), fadeOut: 0.7 });
    this.spawn('glow', { x, y: 1.2, z, life: 0.4, size0: 10, size1: radius * 1.6, bright: 2.4, tint: new Color('#6fb4ff') });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.spawn('arc', { x: x + Math.cos(a) * radius * 0.5, y: 1, z: z + Math.sin(a) * radius * 0.5, life: 0.25, size0: 3.5, size1: 4.5, rot: a, bright: 4, tint: new Color('#a8d8ff') });
    }
  }

  /** Smoke left by a rocket's motor: one puff. */
  trail(x, y, z) {
    this.spawn('puff', { x, y, z, vx: rand(-0.4, 0.4), vy: rand(0.3, 0.9), vz: rand(-0.4, 0.4), drag: 1, life: rand(0.6, 1.0), size0: 0.4, size1: 1.7, alpha: 0.32, tint: new Color('#c9cdd4'), frame0: Math.floor(Math.random() * 25), fadeIn: 0.05, fadeOut: 0.7, spin: rand(-1, 1) });
  }

  /** A burning wreck, for `seconds`: flames, black smoke rising, now and then a spark. */
  burn(get, seconds) {
    const until = seconds;
    let t = 0;
    let next = 0;
    const tick = (dt) => {
      t += dt;
      next -= dt;
      if (next > 0) return t < until;
      next = 0.07;
      const p = get();
      if (!p) return false;
      this.spawn('flame', { x: p.x + rand(-0.8, 0.8), y: p.y + 0.9, z: p.z + rand(-0.8, 0.8), vy: rand(1, 2.5), life: rand(0.5, 0.9), size0: 1.6, size1: 2.6, bright: 2.2, rot: rand(-0.3, 0.3) });
      if (Math.random() < 0.3) this.spawn('blacksmoke', { x: p.x + rand(-0.5, 0.5), y: p.y + 1.8, z: p.z + rand(-0.5, 0.5), vy: rand(2.5, 4), vx: rand(-0.6, 0.6), vz: rand(-0.6, 0.6), drag: 0.4, life: rand(2.2, 3.4), size0: 1.4, size1: 5, alpha: 0.6, frame0: Math.floor(Math.random() * 25), fadeIn: 0.3, spin: rand(-0.3, 0.3) });
      return t < until;
    };
    return tick;
  }

  dispose() {
    for (const l of Object.values(this.layers)) {
      l.mesh.removeFromParent();
      l.dispose();
    }
    for (const t of this.textures) t.dispose();
    this.layers = {};
  }
}

export const tmpV = new Vector3();
