// The sky over a track at the blue hour, drawn by a shader of our own (the physical sky models go
// black once the sun is below the horizon): deep blue overhead, a warm afterglow low in the west
// where the sun went down, a cool band round the rest of the horizon, a few early stars, and a
// layer of high cloud lit pink and orange from below on the sunset side and slate blue elsewhere.
// Drawn once into a cube (the background) and turned into the light it gives (an environment map).
import {
  BackSide,
  Color,
  CubeCamera,
  HalfFloatType,
  LinearMipmapLinearFilter,
  MathUtils,
  Mesh,
  PMREMGenerator,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  WebGLCubeRenderTarget,
} from 'three';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize( position );
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}`;

const FRAG = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uZenith;
uniform vec3 uHigh;
uniform vec3 uHorizonCool;
uniform vec3 uHorizonWarm;
uniform vec3 uGlow;
uniform vec3 uBelow;
uniform float uClouds;
uniform float uStars;
varying vec3 vDir;

float hash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float noise( vec2 p ) {
  vec2 i = floor( p ), f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), u.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + vec2( 1, 1 ) ), u.x ), u.y );
}
float fbm( vec2 p ) {
  float a = 0.5, s = 0.0;
  for ( int i = 0; i < 6; i++ ) { s += a * noise( p ); p = p * 2.03 + vec2( 17.1, 9.3 ); a *= 0.5; }
  return s;
}

void main() {
  vec3 d = normalize( vDir );
  float h = d.y;
  // how close to the sunset, round the horizon (1 facing it, -1 opposite)
  vec2 sh = normalize( uSun.xz );
  vec2 dh = normalize( d.xz + 1e-5 );
  float toward = dot( dh, sh );
  float warmth = pow( max( toward * 0.5 + 0.5, 0.0 ), 2.6 );
  vec3 horizon = mix( uHorizonCool, uHorizonWarm, warmth );
  // up from the horizon to the zenith
  float up = clamp( h, 0.0, 1.0 );
  vec3 col = mix( horizon, uHigh, smoothstep( 0.0, 0.22, up ) );
  col = mix( col, uZenith, smoothstep( 0.12, 0.85, up ) );
  // the afterglow: a broad warm bloom low over where the sun set
  float near = max( dot( d, normalize( uSun ) ), 0.0 );
  col += uGlow * pow( near, 7.0 ) * ( 1.0 - smoothstep( 0.0, 0.35, up ) ) * 1.6;
  col += uGlow * 0.25 * pow( near, 2.0 ) * ( 1.0 - smoothstep( 0.0, 0.6, up ) );
  // below the horizon: the haze over the sea and the land
  col = mix( col, uBelow, smoothstep( 0.0, -0.06, h ) );
  // early stars, only high up
  if ( h > 0.25 ) {
    vec2 sp = d.xz / ( h + 0.2 ) * 260.0;
    vec2 cell = floor( sp );
    float star = hash( cell );
    vec2 off = fract( sp ) - 0.5 - ( vec2( hash( cell + 3.1 ), hash( cell + 7.7 ) ) - 0.5 ) * 0.7;
    float s = step( 0.9965, star ) * smoothstep( 0.09, 0.0, length( off ) );
    col += vec3( 0.8, 0.85, 1.0 ) * s * uStars * smoothstep( 0.25, 0.7, h ) * ( 0.4 + star * 2.0 );
  }
  // a layer of high cloud, seen in perspective, thinning to the horizon
  if ( h > 0.0 ) {
    vec2 cp = d.xz / ( h + 0.06 ) * 1.6;
    float n = fbm( cp + vec2( 3.0, 1.5 ) );
    float cover = smoothstep( 0.62 - uClouds * 0.35, 0.92, n ) * smoothstep( 0.0, 0.08, h );
    // lit from below by the afterglow on the sunset side, slate blue on the far side
    vec3 lit = mix( vec3( 0.16, 0.2, 0.34 ), uGlow * 1.25 + vec3( 0.25, 0.12, 0.18 ), warmth * ( 1.0 - smoothstep( 0.0, 0.5, up ) ) );
    vec3 cloud = mix( lit, uZenith * 1.4, smoothstep( 0.2, 0.9, up ) * 0.6 );
    col = mix( col, cloud, cover * 0.85 );
  }
  gl_FragColor = vec4( col, 1.0 );
}`;

const linear = (hex, k = 1) => new Color(hex).multiplyScalar(k);

/**
 * @param {import('three').WebGLRenderer} renderer
 * @param {object} [o] elevation and azimuth of the set sun in degrees (azimuth 0 = north, 90 =
 *        east), colours of the sky's parts (sRGB hex) and their strength
 */
export function makeSky(renderer, o = {}) {
  const elevation = MathUtils.degToRad(o.elevation ?? -4);
  const azimuth = MathUtils.degToRad(o.azimuth ?? 262);
  // north is -Z in this project, east +X
  const sun = new Vector3(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)).normalize();
  const k = o.strength ?? 1;
  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: BackSide,
    depthWrite: false,
    uniforms: {
      uSun: { value: sun },
      uZenith: { value: linear(o.zenith ?? '#0a1633', 0.55 * k) },
      uHigh: { value: linear(o.high ?? '#243f7a', 0.9 * k) },
      uHorizonCool: { value: linear(o.horizonCool ?? '#6d7fae', 1.0 * k) },
      uHorizonWarm: { value: linear(o.horizonWarm ?? '#e79a6e', 1.25 * k) },
      uGlow: { value: linear(o.glow ?? '#ff8a4a', 0.9 * k) },
      uBelow: { value: linear(o.below ?? '#28324a', 0.8 * k) },
      uClouds: { value: o.clouds ?? 0.5 },
      uStars: { value: o.stars ?? 1 },
    },
  });
  const scene = new Scene();
  const dome = new Mesh(new SphereGeometry(100, 64, 32), material);
  scene.add(dome);
  const size = o.size ?? 1024;
  const target = new WebGLCubeRenderTarget(size, { type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  const cube = new CubeCamera(1, 1000, target);
  cube.update(renderer, scene);
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromCubemap(target.texture);
  pmrem.dispose();
  dome.geometry.dispose();
  material.dispose();
  return {
    background: target.texture,
    environment: env.texture,
    sun,
    dispose() {
      target.dispose();
      env.dispose();
    },
  };
}
