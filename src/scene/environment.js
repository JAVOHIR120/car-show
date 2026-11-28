import {
  PMREMGenerator,
  DataUtils,
  DirectionalLight,
  Mesh,
  LatheGeometry,
  CircleGeometry,
  PlaneGeometry,
  MeshStandardMaterial,
  ShaderMaterial,
  Vector2,
  Color,
  NormalBlending,
} from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { assetUrl, withRetry } from '../assetUrl.js';

/** Flush turntable: radius of the inlaid trim ring, in metres. */
export const TURNTABLE_RADIUS = 3.3;
const FLOOR_RADIUS = 26;

// Radiance peaks above this are clamped before PMREM so the strip lights cannot turn into
// Infinity in half floats or sparkle in rough reflections.
const HDR_PEAK = 400;

export function clampHalfFloatPeaks(texture, cap) {
  const data = texture.image.data;
  if (!(data instanceof Uint16Array)) return;
  const capBits = DataUtils.toHalfFloat(cap);
  // Positive half floats sort like unsigned integers, so an integer compare is enough.
  for (let i = 0; i < data.length; i++) {
    if (i % 4 === 3) continue;
    const v = data[i];
    if (v < 0x8000 && v > capBits) data[i] = capBits;
  }
  texture.needsUpdate = true;
}

function loadHdr(url) {
  return withRetry(() => new Promise((resolve, reject) => new HDRLoader().load(url, resolve, undefined, reject)));
}

const RADIAL_FADE_PARS = /* glsl */ `
  varying vec3 vFloorPos;
  uniform float uFadeStart;
  uniform float uFadeEnd;
`;

/**
 * Polished dark floor lit by the room (IBL + key shadow). Its edge dissolves into the
 * out-of-focus room, so there is no visible horizon line.
 */
function createFloor() {
  const material = new MeshStandardMaterial({
    color: 0x0c0d0f,
    roughness: 0.34,
    metalness: 0.0,
    transparent: true,
    depthWrite: false,
    dithering: true,
  });
  const uniforms = { uFadeStart: { value: FLOOR_RADIUS * 0.34 }, uFadeEnd: { value: FLOOR_RADIUS * 0.98 } };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vFloorPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvFloorPos = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${RADIAL_FADE_PARS}`)
      .replace(
        '#include <dithering_fragment>',
        `gl_FragColor.a *= 1.0 - smoothstep(uFadeStart, uFadeEnd, length(vFloorPos.xy));\n#include <dithering_fragment>`,
      );
  };
  const mesh = new Mesh(new CircleGeometry(FLOOR_RADIUS, 128), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.renderOrder = -6;
  return mesh;
}

/**
 * Planar reflection laid over the floor: Fresnel weighted, slightly blurred (a polished
 * floor is never a perfect mirror), stronger inside the turntable.
 */
function createReflection(size) {
  const shader = {
    name: 'FloorReflection',
    uniforms: {
      color: { value: null },
      tDiffuse: { value: null },
      textureMatrix: { value: null },
      uBlur: { value: 0.007 },
      uStrength: { value: 0.58 },
      uTurntable: { value: TURNTABLE_RADIUS },
      uFadeStart: { value: FLOOR_RADIUS * 0.3 },
      uFadeEnd: { value: FLOOR_RADIUS * 0.9 },
    },
    vertexShader: /* glsl */ `
      uniform mat4 textureMatrix;
      varying vec4 vUv;
      varying vec3 vFloorPos;
      varying vec3 vWorldPos;
      void main() {
        vUv = textureMatrix * vec4(position, 1.0);
        vFloorPos = position;
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uBlur;
      uniform float uStrength;
      uniform float uTurntable;
      uniform float uFadeStart;
      uniform float uFadeEnd;
      varying vec4 vUv;
      varying vec3 vFloorPos;
      varying vec3 vWorldPos;
      void main() {
        vec2 uv = vUv.xy / vUv.w;
        // 9-tap disc: enough to take the mirror edge off without a second pass.
        vec3 refl = texture2D(tDiffuse, uv).rgb * 0.2;
        refl += texture2D(tDiffuse, uv + uBlur * vec2( 1.0,  0.0)).rgb * 0.1;
        refl += texture2D(tDiffuse, uv + uBlur * vec2(-1.0,  0.0)).rgb * 0.1;
        refl += texture2D(tDiffuse, uv + uBlur * vec2( 0.0,  1.0)).rgb * 0.1;
        refl += texture2D(tDiffuse, uv + uBlur * vec2( 0.0, -1.0)).rgb * 0.1;
        refl += texture2D(tDiffuse, uv + uBlur * vec2( 0.7,  0.7)).rgb * 0.1;
        refl += texture2D(tDiffuse, uv + uBlur * vec2(-0.7,  0.7)).rgb * 0.1;
        refl += texture2D(tDiffuse, uv + uBlur * vec2( 0.7, -0.7)).rgb * 0.1;
        refl += texture2D(tDiffuse, uv + uBlur * vec2(-0.7, -0.7)).rgb * 0.1;

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float cosTheta = clamp(viewDir.y, 0.0, 1.0); // the floor normal is +Y
        float fresnel = 0.05 + 0.95 * pow(1.0 - cosTheta, 5.0);

        float r = length(vFloorPos.xy);
        // The turntable is lacquered; the hall floor around it is a little duller.
        float finish = mix(1.0, 0.72, smoothstep(uTurntable - 0.01, uTurntable + 0.01, r));
        float fade = 1.0 - smoothstep(uFadeStart, uFadeEnd, r);
        float a = clamp(fresnel * 1.9 * finish * uStrength, 0.0, 0.92) * fade;

        gl_FragColor = vec4(refl, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  };
  const reflector = new Reflector(new CircleGeometry(FLOOR_RADIUS * 0.92, 96), {
    textureWidth: size,
    textureHeight: size,
    multisample: 4,
    clipBias: 0.002,
    shader,
  });
  reflector.material.transparent = true;
  reflector.material.depthWrite = false;
  reflector.material.blending = NormalBlending;
  reflector.rotation.x = -Math.PI / 2;
  reflector.position.y = 0.002;
  reflector.renderOrder = -4;
  return reflector;
}

/**
 * Satin-metal ring inlaid in the floor: marks the turntable. Bevelled, 3 mm proud.
 * 6 cm wide: seen almost edge-on at the far side of the platform, anything narrower falls under
 * one pixel and breaks into dashes.
 */
function createTurntableRing() {
  const R = TURNTABLE_RADIUS;
  const w = 0.06;
  const h = 0.0035;
  const b = 0.0015;
  const profile = [
    new Vector2(R, 0),
    new Vector2(R + b, h),
    new Vector2(R + w - b, h),
    new Vector2(R + w, 0),
  ];
  const ring = new Mesh(
    new LatheGeometry(profile, 192),
    new MeshStandardMaterial({ color: 0xa9adb3, roughness: 0.28, metalness: 1.0 }),
  );
  ring.position.y = 0.0025;
  ring.receiveShadow = true;
  return ring;
}

/**
 * Soft contact occlusion under the car: a rounded-rectangle falloff with per-pixel dither
 * (a canvas gradient would band on the dark floor).
 */
function createContactShadow() {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      uSize: { value: new Vector2(4, 7) },
      uHalf: { value: new Vector2(1, 2.2) },
      uSoft: { value: 0.5 },
      uStrength: { value: 0.86 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vPos;
      uniform vec2 uSize;
      void main() {
        vPos = position.xy * uSize; // metres on the floor
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vPos;
      uniform vec2 uHalf;
      uniform float uSoft;
      uniform float uStrength;
      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
      }
      void main() {
        // Signed distance to a rounded rectangle the size of the car footprint.
        vec2 q = abs(vPos) - (uHalf - vec2(0.35));
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.35;
        float a = 1.0 - smoothstep(-uSoft, uSoft, d);
        a = a * a * (3.0 - 2.0 * a);
        a *= uStrength;
        a += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
        gl_FragColor = vec4(0.0, 0.0, 0.0, clamp(a, 0.0, 1.0));
      }
    `,
  });
  const mesh = new Mesh(new PlaneGeometry(1, 1), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  mesh.renderOrder = -3;
  // width along X, length along Z (the plane's local Y after the -90 degree turn).
  mesh.setFootprint = (width, length) => {
    mesh.scale.set(width + 2.4, length + 2.4, 1);
    material.uniforms.uSize.value.set(mesh.scale.x, mesh.scale.y);
    material.uniforms.uHalf.value.set(width / 2, length / 2);
  };
  return mesh;
}

/**
 * Real photographed light (Poly Haven "Empty Warehouse 01", CC0).
 * The HDR lights the car through PMREM and is also the backdrop, thrown out of focus so the
 * room reads as depth behind the car. The floor is geometry, so the car truly stands on it.
 */
export async function createEnvironment({ renderer, scene, quality, onProgress }) {
  const hdrUrl = assetUrl(quality === 'high' ? 'hdri/empty_warehouse_01_2k.hdr' : 'hdri/empty_warehouse_01_1k.hdr');
  const hdr = await loadHdr(hdrUrl);
  onProgress?.();

  clampHalfFloatPeaks(hdr, HDR_PEAK);
  const pmrem = new PMREMGenerator(renderer);
  const envTarget = pmrem.fromEquirectangular(hdr);
  hdr.dispose();
  pmrem.dispose();
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 1.0;
  scene.background = envTarget.texture;
  scene.backgroundBlurriness = 0.035;
  scene.backgroundIntensity = 0.4;

  // Soft key from above, matching the strip lights. Its job is the grounded shadow.
  const key = new DirectionalLight(0xfff4e6, 1.2);
  key.position.set(2.6, 9.5, 3.4);
  key.target.position.set(0, 0, 0);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -3.6;
  key.shadow.camera.right = 3.6;
  key.shadow.camera.top = 3.6;
  key.shadow.camera.bottom = -3.6;
  key.shadow.camera.near = 4;
  key.shadow.camera.far = 16;
  key.shadow.radius = 5;
  key.shadow.bias = -0.0002;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);

  const floor = createFloor();
  scene.add(floor);

  const reflection = quality === 'high' ? createReflection(1024) : null;
  if (reflection) scene.add(reflection);

  const ring = createTurntableRing();
  scene.add(ring);

  const contact = createContactShadow();
  scene.add(contact);

  const env = {
    key,
    floor,
    reflection,
    ring,
    contact,
    onMirrorPass: null, // (on: boolean) => void, set by the stage
    dispose,
  };

  if (reflection) {
    // The mirror must not see what lies in its own plane: the contact shadow would come back as
    // a second, darker blob and the ring as a doubled line.
    const drawMirror = reflection.onBeforeRender;
    reflection.onBeforeRender = function (...args) {
      contact.visible = false;
      ring.visible = false;
      env.onMirrorPass?.(true);
      try {
        drawMirror.apply(this, args);
      } finally {
        contact.visible = true;
        ring.visible = true;
        env.onMirrorPass?.(false);
      }
    };
  }

  return env;

  function dispose() {
    scene.environment = null;
    scene.background = null;
    envTarget.dispose();
    for (const mesh of [floor, ring, contact]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    if (reflection) {
      reflection.geometry.dispose();
      reflection.dispose();
    }
    key.dispose();
  }
}
