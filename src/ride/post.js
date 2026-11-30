// The street seen through a camera rather than drawn: after the scene is rendered (in linear
// light, half-float, four samples per pixel) come the soft shadow of everything near everything
// else (ground-truth ambient occlusion: the foot of a wall, the kerb, under the eaves and the
// trees), a faint glow round the brightest light, a colour grade with a vignette and a little
// grain, and last the tone curve (AgX: highlights roll off like film instead of clipping).
// Only on a discrete graphics card: on built-in graphics the ride draws straight to the screen.
import { DepthTexture, HalfFloatType, Vector2, Vector3, WebGLRenderTarget } from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * Highlights held under a ceiling before the glow. A lamp's specular spot on glossy paint (a car
 * just ahead in the headlights, a blast on chrome) can be thousands of times brighter than the dusk
 * round it. The tone curve shows it white either way, but the glow spread it as a milky veil over
 * the whole screen. Above the ceiling (linear light, already white after the tone curve) a colour
 * keeps its hue and is scaled down.
 */
const Ceiling = {
  name: 'Ceiling',
  uniforms: {
    tDiffuse: { value: null },
    ceiling: { value: 16 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float ceiling;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D( tDiffuse, vUv );
      float m = max( c.r, max( c.g, c.b ) );
      c.rgb *= min( 1.0, ceiling / max( m, 1e-4 ) );
      gl_FragColor = c;
    }`,
};

/** Colour grade in linear light, before the tone curve. */
const Grade = {
  name: 'Grade',
  uniforms: {
    tDiffuse: { value: null },
    saturation: { value: 1.1 },
    tint: { value: new Vector3(1.0, 1.0, 1.0) }, // the warm light of a Samarkand summer
    vignette: { value: 0.28 },
    grain: { value: 0.014 },
    seed: { value: 0 },
    // the sky only (where nothing was drawn): the deep blue of a clear day over Samarkand
    tDepth: { value: null },
    skySaturation: { value: 1.75 },
    skyGain: { value: 0.9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float saturation;
    uniform vec3 tint;
    uniform float vignette;
    uniform float grain;
    uniform float seed;
    uniform sampler2D tDepth;
    uniform float skySaturation;
    uniform float skyGain;
    varying vec2 vUv;
    float hash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) + seed ) * 43758.5453 ); }
    void main() {
      vec4 c = texture2D( tDiffuse, vUv );
      float l = dot( c.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
      c.rgb = max( mix( vec3( l ), c.rgb, saturation ), 0.0 ) * tint;
      float sky = step( 0.99999, texture2D( tDepth, vUv ).x );
      float ls = dot( c.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
      c.rgb = mix( c.rgb, max( mix( vec3( ls ), c.rgb, skySaturation ), 0.0 ) * skyGain, sky );
      vec2 d = vUv - 0.5;
      c.rgb *= 1.0 - vignette * dot( d, d ) * 2.0;
      c.rgb *= 1.0 + ( hash( vUv * 1024.0 ) - 0.5 ) * grain;
      gl_FragColor = c;
    }`,
};

/**
 * @param {import('three').WebGLRenderer} renderer
 * @param {import('three').Scene} scene
 * @param {import('three').Camera} camera
 * @param {{bloom?: {strength:number, radius:number, threshold:number}, grade?: object, ao?: boolean}} [o]
 *        a world's own finish (the race tracks at dusk glow more and are graded cooler than the
 *        city by day); `ao: false` leaves out the ambient occlusion (the costliest pass)
 */
/**
 * Hides (or shows again) what must stay out of the ambient occlusion: see-through effects (smoke,
 * fire, sparks) write no depth, so the occlusion would be worked out from what lies behind them
 * with their own quads in the normals: a pattern of dots over every puff. They are listed in
 * scene.userData.noAo.
 */
class AoVeil extends Pass {
  constructor(scene, visible) {
    super();
    this.scene = scene;
    this.visibleAfter = visible;
    this.needsSwap = false;
  }

  render() {
    for (const o of this.scene.userData.noAo ?? []) o.visible = this.visibleAfter;
  }
}

export function createPost(renderer, scene, camera, o = {}) {
  const size = renderer.getDrawingBufferSize(new Vector2());
  let w = size.x;
  let h = size.y;
  const target = new WebGLRenderTarget(w, h, { type: HalfFloatType, samples: 4 });
  target.depthTexture = new DepthTexture(w, h);
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(1);
  composer.setSize(w, h);

  const scenePass = new RenderPass(scene, camera);
  // radius in metres: a wall darkens the ground for a metre or two, a kerb for a hand
  const ao = new GTAOPass(scene, camera, w, h, { depthTexture: target.depthTexture }, { radius: 2.2, distanceExponent: 1.4, thickness: 3, scale: 1.6, samples: 12, distanceFallOff: 1 });
  ao.blendIntensity = 1;
  const b = o.bloom ?? { strength: 0.1, radius: 0.5, threshold: 1.5 };
  const glow = new UnrealBloomPass(new Vector2(w / 2, h / 2), b.strength, b.radius, b.threshold);
  const grade = new ShaderPass(Grade);
  for (const [k, v] of Object.entries(o.grade ?? {})) {
    const u = grade.uniforms[k];
    if (u?.value?.set && Array.isArray(v)) u.value.set(...v);
    else if (u) u.value = v;
  }
  const output = new OutputPass();
  const ceiling = new ShaderPass(Ceiling);
  const useAo = o.ao !== false;
  for (const pass of useAo ? [scenePass, new AoVeil(scene, false), ao, new AoVeil(scene, true), ceiling, glow, grade, output] : [scenePass, ceiling, glow, grade, output]) composer.addPass(pass);
  const now = new Vector2();

  return {
    composer,
    ao,
    grade,
    render() {
      renderer.getDrawingBufferSize(now);
      if (now.x !== w || now.y !== h) {
        w = now.x;
        h = now.y;
        composer.setSize(w, h);
      }
      // the scene is drawn into whichever buffer is the read buffer this frame: its depth
      const depth = composer.readBuffer.depthTexture;
      if (useAo) {
        ao.gtaoMaterial.uniforms.tDepth.value = depth;
        ao.pdMaterial.uniforms.tDepth.value = depth;
      }
      grade.uniforms.seed.value = (grade.uniforms.seed.value + 0.618) % 16;
      grade.uniforms.tDepth.value = depth;
      composer.render();
    },
    dispose() {
      composer.dispose();
      ao.dispose();
      glow.dispose();
      ceiling.dispose();
      output.dispose();
      target.dispose();
    },
  };
}
