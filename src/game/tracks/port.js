// Track 1, the Port: a container terminal at the blue hour. The long straight runs along the quay
// under a row of quay cranes with the sea and a moored box ship beside it; turn 1 leads into a canyon of
// stacked containers, a hairpin round a warehouse, sweepers between the sheds along the rails, and
// a long left round the tank farm back onto the quay.
import { Color, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import points, { QUAY_Z } from './port.points.js';
import { surface } from '../assets.js';
import { buildPortScenery } from './portScenery.js';
import { falloff } from '../../audio/ambience.js';
import SOUNDS from '../../audio/sets/port.json';

export default {
  id: 'port',
  name: 'Port Nocturne',
  ...points,
  start: 240, // metres along the centre line from the first point: the start line
  bounds: { minX: -1600, maxX: 1600, minZ: -1600, maxZ: 2800 },
  roadTint: '#8f8f8f',
  roadRoughness: 0.74,
  barrierTint: '#b4b3ad',
  sky: { elevation: -4, azimuth: 262, clouds: 0.5, stars: 1 },
  light: { sky: '#7088bd', ground: '#2b2722', fill: 1.15, key: '#dbe5ff', keyIntensity: 1.4, keyDir: [0.42, 1, 0.3] },
  fog: { color: '#36435c', near: 220, far: 2200 },
  exposure: 1.25,
  // the lamps and the cranes' lights glow; the grade keeps the dusk blue, the sky as drawn
  post: { bloom: { strength: 0.42, radius: 0.55, threshold: 1.05 }, grade: { saturation: 1.06, tint: [0.97, 1.0, 1.05], vignette: 0.32, grain: 0.018, skySaturation: 1.0, skyGain: 1.0 } },
  mapAreas: [{ kind: 'water', ring: [-1600, QUAY_Z, 1600, QUAY_Z, 1600, 2800, -1600, 2800] }],
  // the port's own sound, from real recordings (tools/audio/port-ambience.mjs): a port at night
  // and its terminal in the distance everywhere; the ship being loaded strongest beside her (her
  // hull runs x -500 to -208 along the quay); the water at the quay wall near the edge
  ambience: {
    dir: 'audio/port',
    layers: [
      { ...SOUNDS.port_night, gain: 0.5 },
      { ...SOUNDS.terminal_distant, gain: 0.35 },
      { ...SOUNDS.dock_loading, gain: (x, z) => 0.8 * falloff(Math.hypot(Math.max(-500 - x, 0, x + 208), z - (QUAY_Z + 20)), 30, 260) },
      { ...SOUNDS.water_lapping, gain: (x, z) => 0.6 * falloff(Math.abs(z - QUAY_Z), 6, 70) },
    ],
  },

  async build(ctx) {
    const { group, own } = ctx;
    // the yard: worn concrete everywhere on land
    const yard = await surface('concrete_floor_worn_001');
    const ground = new PlaneGeometry(3200, QUAY_Z + 1600, 1, 1);
    ground.rotateX(-Math.PI / 2);
    ground.translate(0, 0, (QUAY_Z - 1600) / 2);
    // metric UVs: one repeat every 7 m
    const uv = ground.attributes.uv;
    const pos = ground.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) / 7, pos.getZ(i) / 7);
    const groundMat = own(
      new MeshStandardMaterial({ map: yard.diff, normalMap: yard.nor_gl, roughnessMap: yard.rough, color: new Color('#6f6e6a') }),
    );
    // A yard is never one even grey: patches of newer and older concrete, oil, a wet sheen in the
    // hollows, laid by noise in world space so the 7 m tiles never show.
    groundMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vYard;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvYard = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec2 vYard;
          float yh( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
          float yn( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
            return mix( mix( yh( i ), yh( i + vec2( 1, 0 ) ), f.x ), mix( yh( i + vec2( 0, 1 ) ), yh( i + vec2( 1, 1 ) ), f.x ), f.y ); }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float big = yn( vYard / 41.0 ) * 0.6 + yn( vYard / 13.0 ) * 0.4;
          float slabs = step( 0.5, yh( floor( vYard / 6.0 ) ) ) * 0.08;
          diffuseColor.rgb *= 0.72 + 0.42 * big - slabs;
          float oil = smoothstep( 0.78, 0.9, yn( vYard / 5.3 + 17.0 ) );
          diffuseColor.rgb *= 1.0 - oil * 0.35;`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor *= 1.0 - 0.45 * smoothstep( 0.72, 0.9, yn( vYard / 9.0 + 3.0 ) );`,
        );
    };
    groundMat.customProgramCacheKey = () => 'port-yard';
    const g = new Mesh(own(ground), groundMat);
    g.receiveShadow = true;
    g.name = 'yard';
    group.add(g);
    return buildPortScenery(ctx);
  },
};
