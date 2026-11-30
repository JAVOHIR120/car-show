// What makes the Port feel worked in: lit advertising boards on the barriers (as a night race dresses
// them), catch fences, cones, the beams of the floodlights in the evening haze, and the lights'
// reflections drawn long on the water. (Trucks, cranes and buildings are models: portModels.js.)
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { QUAY_Z, WATER_Y } from './port.points.js';

let seed = 41;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** An advertising board's face: a made-up sponsor, lit from behind. */
function boardTexture(name, bg, fg) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 112;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 112);
  g.fillStyle = fg;
  g.font = '800 64px Barlow Condensed, Arial Narrow, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(name, 256, 60);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  g.fillRect(0, 104, 512, 8);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A chain-link mesh: diamonds of galvanised wire, see-through between. */
function chainTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(200,205,210,1)';
  g.lineWidth = 3;
  for (let i = -128; i <= 256; i += 32) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 128, 128);
    g.moveTo(i + 128, 0);
    g.lineTo(i, 128);
    g.stroke();
  }
  const t = new CanvasTexture(c);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** A soft light beam: a cone, brightest at the lamp, fading down and to its rim. */
function beamGeometry(top, bottom, h) {
  const g = new CylinderGeometry(top, bottom, h, 24, 6, true);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = (pos.getY(i) + h / 2) / h; // 0 at the bottom, 1 at the lamp
    const a = Math.pow(y, 1.6) * 0.9 + 0.1 * y;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = a;
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.translate(0, -h / 2, 0);
  return g;
}

/**
 * @param {object} ctx the track's build context (track.js) plus the port's materials and pools
 */
export function portLife(ctx, { pools, cranes }) {
  const { group, own, clearance, c } = ctx;
  const out = { update: null };

  // --- lit advertising boards on the barriers: the straight, turn 1, the canyon, the sweepers ------
  const brands = [
    ['KARAVAN LINE', '#0f2f63', '#ffffff'],
    ['NOVA FUEL', '#d1261b', '#ffffff'],
    ['TERMINAL 5', '#111216', '#f5c518'],
    ['BLUE HOUR', '#ffffff', '#0f2f63'],
    ['SILK ROAD LOGISTICS', '#1d6b4a', '#ffffff'],
    ['VELOX TYRES', '#f5c518', '#111216'],
  ];
  const boardGeos = brands.map(() => []);
  for (let s = 30, k = 0; s < c.length; s += 9, k++) {
    const i = Math.round(s / c.step) % c.count;
    // only on the outside of the bends and both sides of the straights
    const bend = c.curv[i];
    for (const side of [1, -1]) {
      if (Math.abs(bend) > 1 / 300 && Math.sign(bend) === side) continue;
      if ((k + (side > 0 ? 0 : 3)) % 3 === 1) continue;
      const d = side * (ctx.edge(i) + 0.3);
      const x = c.x[i] + c.nx[i] * d;
      const z = c.z[i] + c.nz[i] * d;
      const g = new PlaneGeometry(4.2, 0.8);
      const face = new Vector3(-c.nx[i] * side, 0, -c.nz[i] * side);
      const m = new Matrix4().lookAt(face, new Vector3(), new Vector3(0, 1, 0));
      m.setPosition(x, 0.81 + 0.45, z);
      g.applyMatrix4(m);
      boardGeos[(k * 7 + (side > 0 ? 0 : 2)) % brands.length].push(g);
    }
  }
  brands.forEach(([name, bg, fg], b) => {
    if (!boardGeos[b].length) return;
    const tex = own(boardTexture(name, bg, fg));
    const mat = own(new MeshStandardMaterial({ map: tex, emissive: new Color('#ffffff'), emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.45 }));
    const mesh = new Mesh(own(mergeGeometries(boardGeos[b])), mat);
    boardGeos[b].forEach((g) => g.dispose());
    mesh.name = `boards-${name}`;
    group.add(mesh);
  });

  // --- catch fences behind the barriers along the yard sides -------------------------------------
  const chain = own(chainTexture());
  // alpha to coverage: the wires stay smooth with multisampling instead of breaking up in steps
  const fenceMat = own(new MeshStandardMaterial({ map: chain, alphaTest: 0.35, alphaToCoverage: true, side: DoubleSide, color: '#aeb4ba', metalness: 0.6, roughness: 0.5 }));
  // The wire's edge sharpened to one pixel wide at every distance (the alpha rescaled by how fast
  // it changes across the screen): with alpha to coverage the far mesh stays a fine continuous
  // weave instead of rows of dots.
  fenceMat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `diffuseColor.a = clamp( ( diffuseColor.a - alphaTest ) / max( fwidth( diffuseColor.a ), 1e-4 ) + 0.5, 0.0, 1.0 );`,
    );
  };
  fenceMat.customProgramCacheKey = () => 'fence-sharp-alpha';
  const fences = [];
  const posts = [];
  const H = 3.6;
  for (const side of [1, -1]) {
    let run = [];
    const flush = () => {
      if (run.length < 2) {
        run = [];
        return;
      }
      const pos = [];
      const uv = [];
      let along = 0;
      for (let k = 0; k < run.length; k++) {
        if (k) along += Math.hypot(run[k][0] - run[k - 1][0], run[k][1] - run[k - 1][1]);
        pos.push(run[k][0], 0.82, run[k][1], run[k][0], 0.82 + H, run[k][1]);
        uv.push(along / 0.45, 0, along / 0.45, H / 0.45);
      }
      const idx = [];
      for (let k = 0; k < run.length - 1; k++) idx.push(k * 2, k * 2 + 2, k * 2 + 1, k * 2 + 1, k * 2 + 2, k * 2 + 3);
      const g = new PlaneGeometry(1, 1);
      g.setIndex(idx);
      g.setAttribute('position', new Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
      g.deleteAttribute('normal');
      g.computeVertexNormals();
      fences.push(g);
      run = [];
    };
    for (let s = 0; s < c.length; s += 3) {
      const i = Math.round(s / c.step) % c.count;
      const d = side * (ctx.edge(i) + 0.45);
      const x = c.x[i] + c.nx[i] * d;
      const z = c.z[i] + c.nz[i] * d;
      // along the yard (north) side of the straight and both sides of the sweepers
      const want = (z > 280 && z < 300 && x > -440 && x < 210 && side > 0) || (x > -330 && x < 200 && z > 95 && z < 140);
      if (want) {
        run.push([x, z]);
        if (Math.round(s / 3) % 2 === 0) posts.push(new Matrix4().makeTranslation(x, 0.82 + H / 2, z));
      } else flush();
    }
    flush();
  }
  if (fences.length) {
    const fm = new Mesh(own(mergeGeometries(fences)), fenceMat);
    fences.forEach((g) => g.dispose());
    fm.castShadow = true;
    fm.name = 'catch-fence';
    group.add(fm);
    const postGeo = own(new CylinderGeometry(0.05, 0.05, H, 6));
    const pm = new InstancedMesh(postGeo, own(new MeshStandardMaterial({ color: '#9aa0a6', roughness: 0.42, metalness: 0.85 })), posts.length);
    posts.forEach((m, i) => pm.setMatrixAt(i, m));
    pm.computeBoundingSphere();
    group.add(pm);
  }

  // --- traffic cones at the grid and the hairpin's entry, a few barrels and loose blocks -----------
  const coneGeo = own(new CylinderGeometry(0.04, 0.2, 0.75, 14));
  coneGeo.translate(0, 0.375, 0);
  const coneMat = own(new MeshStandardMaterial({ color: '#ff5a14', roughness: 0.55, emissive: new Color('#ff3a00'), emissiveIntensity: 0.08 }));
  const cones = [];
  for (const [s0, side] of [[ctx.startI * c.step - 60, 1], [ctx.startI * c.step - 60, -1], [1160, 1], [1160, -1], [640, -1]]) {
    for (let k = 0; k < 6; k++) {
      const i = Math.round((s0 + k * 3) / c.step + c.count) % c.count;
      const d = side * (ctx.edge(i) + 1.2);
      cones.push(new Matrix4().makeTranslation(c.x[i] + c.nx[i] * d, 0, c.z[i] + c.nz[i] * d));
    }
  }
  const ci = new InstancedMesh(coneGeo, coneMat, cones.length);
  cones.forEach((m, i) => ci.setMatrixAt(i, m));
  ci.castShadow = true;
  ci.computeBoundingSphere();
  group.add(ci);

  // --- beams of light in the haze under the cranes' booms and from the masts -----------------------
  const beamMat = own(
    new MeshBasicMaterial({ color: new Color('#bcd0ff').multiplyScalar(0.05), vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: true }),
  );
  const beams = [];
  for (const cr of cranes) {
    for (const l of cr.lamps) {
      if (l.y < 30) continue;
      const g = beamGeometry(0.6, 9, l.y - 0.5);
      g.translate(cr.x + l.x, l.y, cr.z + l.z);
      beams.push(g);
    }
  }
  if (beams.length) {
    const bm = new Mesh(own(mergeGeometries(beams)), beamMat);
    beams.forEach((g) => g.dispose());
    bm.renderOrder = 22;
    bm.frustumCulled = false;
    bm.name = 'light-beams';
    group.add(bm);
  }

  // --- the lights' reflections on the water: long soft streaks under the ship and the cranes' tips --
  const streakTex = own(streakTexture());
  const streakMat = own(new MeshBasicMaterial({ map: streakTex, transparent: true, depthWrite: false, blending: AdditiveBlending, color: new Color('#ffe2b8').multiplyScalar(0.9), fog: true }));
  const streaks = [];
  const addStreak = (x, len, colour) => {
    const g = new PlaneGeometry(1.6, len);
    g.rotateX(-Math.PI / 2);
    g.translate(x, WATER_Y + 0.02, QUAY_Z + 60 + len / 2);
    const col = new Color(colour);
    const arr = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < arr.length / 3; i++) arr.set([col.r, col.g, col.b], i * 3);
    g.setAttribute('color', new Float32BufferAttribute(arr, 3));
    streaks.push(g);
  };
  for (const cr of cranes) addStreak(cr.x, 140, '#d8e4ff');
  for (let x = -480; x < -200; x += 37) addStreak(x + rnd() * 10, 90, '#ffd8a0');
  if (streaks.length) {
    streakMat.vertexColors = true;
    const sm2 = new Mesh(own(mergeGeometries(streaks)), streakMat);
    streaks.forEach((g) => g.dispose());
    sm2.renderOrder = 13;
    sm2.name = 'water-streaks';
    group.add(sm2);
  }
  let t = 0;
  out.update = (dt) => {
    t += dt;
    // the reflections shimmer as the waves pass
    streakTex.offset.y = (t * 0.06) % 1;
  };
  return out;
}

/** A broken, shimmering reflection: dashes of light along the streak, fading out at its ends. */
function streakTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 32, 256);
  for (let y = 0; y < 256; y += 3) {
    const a = Math.sin((y / 256) * Math.PI) ** 1.5 * (0.25 + rnd() * 0.75);
    const w = 6 + rnd() * 20;
    g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
    g.fillRect(16 - w / 2, y, w, 1 + rnd() * 2);
  }
  const t = new CanvasTexture(c);
  t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  return t;
}
