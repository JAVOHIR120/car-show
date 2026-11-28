// Street and yard trees with real leaves (photographs from Poly Haven's "Tree Small 02", CC0);
// the trunk's bark and limewash are plain colours, set per vertex.
// A tree is a trunk with a few limbs and a crown of leaf cards: flat sprays of real leaves,
// facing every way, lit as one soft volume. Three shapes (the broad plane tree, a round crown,
// the tall poplar of Central Asian streets), each in three levels of detail.
// The lower trunk is limewashed, as Samarkand paints its street trees.
import {
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  ImageLoader,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  SRGBColorSpace,
} from 'three';
import { assetUrl, withRetry } from '../assetUrl.js';

// One texture (512 x 512): the cluster of leaves, and in one corner a few opaque white texels
// that the trunk takes (its bark and limewash colours are vertex colours). Nothing else shares
// the picture: seen small and far, a texture is its own average, and bark and whitewash next
// to the leaves turned distant trees into white specks.
const LEAF = [0.045, 0.045, 0.955, 0.955];
const SOLID = [0.006, 0.975, 0.025, 0.994];

const CUTOFF = 0.4; // the material's alpha test

/** Share of texels whose alpha is over the cut-off. */
function coverage(data, cutoff, scale = 1) {
  let n = 0;
  const limit = cutoff * 255;
  for (let i = 3; i < data.length; i += 4) if (data[i] * scale > limit) n++;
  return n / (data.length / 4);
}

/**
 * A chain of halvings of a cut-out picture that keep its coverage: each level's alpha is scaled
 * until the same share of texels is over the cut-off as in the full picture.
 */
function coverageMips(canvas, cutoff) {
  const first = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  const want = coverage(first, cutoff);
  const levels = [canvas];
  let src = canvas;
  while (src.width > 1) {
    const w = Math.max(1, src.width >> 1);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = w;
    const x = c.getContext('2d');
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, w, w);
    const img = x.getImageData(0, 0, w, w);
    let lo = 1;
    let hi = 8;
    for (let k = 0; k < 14; k++) {
      const mid = (lo + hi) / 2;
      if (coverage(img.data, cutoff, mid) < want) lo = mid;
      else hi = mid;
    }
    const s = (lo + hi) / 2;
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.min(255, img.data[i] * s);
    x.putImageData(img, 0, 0);
    levels.push(c);
    src = c;
  }
  return levels;
}

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

async function makeAtlas(anisotropy) {
  const leaves = await withRetry(() => new ImageLoader().loadAsync(assetUrl('city/tex/leaves.webp')));
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const x = c.getContext('2d');
  const rand = seeded(77);
  // A spray of leaves, laid over itself at different turns: one dense, roundish cluster.
  for (let i = 0; i < 9; i++) {
    const k = 0.44 + rand() * 0.2;
    x.save();
    x.translate(256 + (rand() - 0.5) * 150, 256 + (rand() - 0.5) * 150);
    x.rotate(rand() * Math.PI * 2);
    x.scale(rand() < 0.5 ? k : -k, k);
    x.drawImage(leaves, -leaves.width / 2, -leaves.height / 2);
    x.restore();
  }
  x.clearRect(0, 0, 24, 24);
  x.fillStyle = '#ffffff';
  x.fillRect(0, 0, 16, 16);
  const t = new CanvasTexture(c);
  // Our own smaller copies: each keeps as many leaf texels over the cut-off as the full one.
  // Plain averaging thins the alpha with every halving, and far crowns broke up into specks
  // that flickered as the car moved.
  t.mipmaps = coverageMips(c, CUTOFF);
  t.generateMipmaps = false;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.minFilter = LinearMipmapLinearFilter;
  return t;
}

/** Growing triangle soup with position, normal, uv and colour. */
class Soup {
  constructor() {
    this.p = [];
    this.n = [];
    this.uv = [];
    this.c = [];
  }

  vert(p, n, u, v, col) {
    this.p.push(p[0], p[1], p[2]);
    this.n.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    this.c.push(col[0], col[1], col[2]);
  }

  /** A tapering tube from a (radius ra) to b (radius rb). */
  tube(a, b, ra, rb, sides, rect, col, v0 = 0, v1 = 1) {
    const ax = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const len = Math.hypot(...ax) || 1;
    const d = ax.map((q) => q / len);
    // any two directions across the axis
    const h = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let ux = [d[1] * h[2] - d[2] * h[1], d[2] * h[0] - d[0] * h[2], d[0] * h[1] - d[1] * h[0]];
    const ul = Math.hypot(...ux);
    ux = ux.map((q) => q / ul);
    const vx = [d[1] * ux[2] - d[2] * ux[1], d[2] * ux[0] - d[0] * ux[2], d[0] * ux[1] - d[1] * ux[0]];
    const ring = (centre, r, k) => {
      const ang = (k / sides) * Math.PI * 2;
      const nx = [0, 1, 2].map((i) => ux[i] * Math.cos(ang) + vx[i] * Math.sin(ang));
      return { p: [0, 1, 2].map((i) => centre[i] + nx[i] * r), n: nx };
    };
    const u = (k) => rect[0] + (rect[2] - rect[0]) * (k / sides);
    const vv = (t) => rect[1] + (rect[3] - rect[1]) * t;
    for (let k = 0; k < sides; k++) {
      const a0 = ring(a, ra, k);
      const a1 = ring(a, ra, k + 1);
      const b0 = ring(b, rb, k);
      const b1 = ring(b, rb, k + 1);
      this.vert(a0.p, a0.n, u(k), vv(v0), col);
      this.vert(a1.p, a1.n, u(k + 1), vv(v0), col);
      this.vert(b1.p, b1.n, u(k + 1), vv(v1), col);
      this.vert(a0.p, a0.n, u(k), vv(v0), col);
      this.vert(b1.p, b1.n, u(k + 1), vv(v1), col);
      this.vert(b0.p, b0.n, u(k), vv(v1), col);
    }
  }

  /** A leaf card: a square of side s at c, lying across `face`, shaded with normal n. */
  card(c, face, s, n, col, spin) {
    const h = Math.abs(face[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let ux = [face[1] * h[2] - face[2] * h[1], face[2] * h[0] - face[0] * h[2], face[0] * h[1] - face[1] * h[0]];
    const ul = Math.hypot(...ux) || 1;
    ux = ux.map((q) => q / ul);
    let vx = [face[1] * ux[2] - face[2] * ux[1], face[2] * ux[0] - face[0] * ux[2], face[0] * ux[1] - face[1] * ux[0]];
    // spin the card in its own plane
    const cs = Math.cos(spin);
    const sn = Math.sin(spin);
    [ux, vx] = [ux.map((q, i) => q * cs + vx[i] * sn), vx.map((q, i) => q * cs - ux[i] * sn)];
    const corner = (i, j) => [0, 1, 2].map((k) => c[k] + (ux[k] * i + vx[k] * j) * s * 0.5);
    const [u0, v0, u1, v1] = LEAF;
    const quad = [
      [corner(-1, -1), u0, v0],
      [corner(1, -1), u1, v0],
      [corner(1, 1), u1, v1],
      [corner(-1, 1), u0, v1],
    ];
    for (const i of [0, 1, 2, 0, 2, 3]) this.vert(quad[i][0], n, quad[i][1], quad[i][2], col);
  }

  geometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

// Shapes, for a tree one metre tall. crown: centre height, half width, half height.
const SHAPES = [
  { name: 'chinor', trunk: 0.34, girth: 0.024, crown: [0.66, 0.33, 0.33], limbs: 5, cards: 150, leaf: [0.12, 0.2, 0.06] },
  { name: 'round', trunk: 0.3, girth: 0.02, crown: [0.63, 0.37, 0.3], limbs: 4, cards: 130, leaf: [0.11, 0.21, 0.05] },
  { name: 'terak', trunk: 0.16, girth: 0.017, crown: [0.57, 0.115, 0.43], limbs: 0, cards: 120, leaf: [0.1, 0.19, 0.06] },
  // a spruce or a thuja of the parks: a cone of dark blue-green, a short trunk
  { name: 'archa', trunk: 0.1, girth: 0.02, crown: [0.55, 0.21, 0.46], limbs: 0, cards: 150, leaf: [0.055, 0.13, 0.085], cone: true },
  // a street tree clipped into a ball (Samarkand plants them along its streets): a bare trunk, a dense round head
  { name: 'shar', trunk: 0.45, girth: 0.032, crown: [0.72, 0.31, 0.27], limbs: 0, cards: 190, leaf: [0.1, 0.21, 0.065], globe: true },
];
const LOD = [
  { cards: 1.6, size: 0.185, sides: 7, limbs: true },
  { cards: 0.3, size: 0.37, sides: 5, limbs: false },
  { cards: 0.07, size: 0.64, sides: 3, limbs: false },
];

/** The near level's leaf cards of a shape: where each sits, how it lies, its light, its size. */
function crownCards(shape, seed) {
  const rand = seeded(seed * 31 + 5);
  const [cy, rw, rh] = shape.crown;
  const out = [];
  const n = Math.round(shape.cards * LOD[0].cards);
  if (shape.cone) {
    // tiers of branches round a cone, widest at the foot, a point at the top
    const y0 = cy - rh;
    for (let i = 0; i < n; i++) {
      const t = 1 - Math.sqrt(rand()); // more at the foot, where the cone is wide
      const a = rand() * Math.PI * 2;
      const r = rw * (1 - t) * (0.7 + 0.3 * rand());
      const d = [Math.cos(a), 0.25, Math.sin(a)];
      const c = [d[0] * r, y0 + t * rh * 2, d[2] * r];
      const face = [d[0] + (rand() - 0.5), 0.6 + rand() * 0.4, d[2] + (rand() - 0.5)];
      const fl = Math.hypot(...face);
      const nn = [d[0] * 0.8, 0.6, d[2] * 0.8];
      const nl = Math.hypot(...nn);
      const light = 0.7 + 0.3 * t;
      const col = [shape.leaf[0] * 8 * light, shape.leaf[1] * 5 * light * (0.92 + rand() * 0.16), shape.leaf[2] * 8 * light];
      out.push({ c, face: face.map((q) => q / fl), n: nn.map((q) => q / nl), col, size: LOD[0].size * (0.75 + rand() * 0.4) * (0.6 + 0.6 * (1 - t)), spin: rand() * Math.PI * 2 });
    }
    return out;
  }
  // A real crown is clumps of foliage on its branches, with sky between them: the cards gather
  // round a few clump centres near the crown's surface instead of filling it evenly.
  const K = shape.globe ? 22 : shape.limbs ? 9 : 7;
  const clumps = [];
  for (let k = 0; k < K; k++) {
    let d;
    do {
      d = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1];
    } while (d[0] * d[0] + d[1] * d[1] + d[2] * d[2] > 1 || d[1] < -0.4);
    const dl = Math.hypot(...d) || 1;
    const depth = 0.55 + 0.3 * rand();
    const deep = shape.globe ? 0.78 + 0.18 * rand() : depth;
    clumps.push([(d[0] / dl) * deep, (d[1] / dl) * deep, (d[2] / dl) * deep, shape.globe ? 0.3 : 0.32 + rand() * 0.16]);
  }
  for (let i = 0; i < n; i++) {
    const cl = clumps[Math.floor(rand() * K)];
    let o;
    do {
      o = [rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1];
    } while (o[0] * o[0] + o[1] * o[1] + o[2] * o[2] > 1);
    // in the crown's own units (a unit sphere), then out to its shape
    let d = [cl[0] + o[0] * cl[3], cl[1] + o[1] * cl[3] * 0.8, cl[2] + o[2] * cl[3]];
    const dl = Math.hypot(...d) || 1;
    const depth = Math.min(1, dl);
    d = d.map((q) => q / dl);
    const c = [d[0] * rw * depth, cy + d[1] * rh * depth, d[2] * rw * depth];
    // the card lies across a direction near the outward one
    let face = [d[0] + (rand() - 0.5) * 1.3, d[1] + (rand() - 0.5) * 1.3, d[2] + (rand() - 0.5) * 1.3];
    const fl = Math.hypot(...face) || 1;
    face = face.map((q) => q / fl);
    // lit as part of one rounded crown, leaning up
    let nn = [d[0], d[1] * 0.8 + 0.35, d[2]];
    const nl = Math.hypot(...nn);
    nn = nn.map((q) => q / nl);
    const light = (0.66 + 0.4 * (d[1] * 0.5 + 0.5)) * (0.72 + 0.28 * depth);
    const col = [shape.leaf[0] * 8 * light * (0.9 + rand() * 0.2), shape.leaf[1] * 5 * light * (0.92 + rand() * 0.16), shape.leaf[2] * 8 * light];
    const size = LOD[0].size * (0.8 + rand() * 0.45) * Math.max(0.55, Math.min(1, rw / 0.3 + 0.1));
    out.push({ c, face, n: nn, col, size, spin: rand() * Math.PI * 2 });
  }
  return out;
}

function buildTree(shape, lod, seed) {
  const rand = seeded(seed);
  const s = new Soup();
  const L = LOD[lod];
  const [cy, rw, rh] = shape.crown;
  const BARKC = [0.13, 0.1, 0.075]; // bark
  // limewash; not on the far tree: a white foot a fraction of a pixel wide only sparkles
  const LIMEC = lod === 2 ? BARKC : [0.82, 0.8, 0.74];
  const lime = Math.min(0.1, shape.trunk * 0.42);
  // trunk: the limewashed foot, then bark into the crown
  s.tube([0, 0, 0], [0, lime, 0], shape.girth * 1.18, shape.girth, L.sides, SOLID, LIMEC);
  s.tube([0, lime, 0], [0, cy + (shape.limbs ? -rh * 0.3 : rh * 0.55), 0], shape.girth, shape.girth * 0.5, L.sides, SOLID, BARKC);
  if (L.limbs) {
    for (let i = 0; i < shape.limbs; i++) {
      const a = (i / shape.limbs) * Math.PI * 2 + rand() * 0.8;
      const from = [0, shape.trunk * (0.82 + rand() * 0.3), 0];
      const to = [Math.cos(a) * rw * (0.55 + rand() * 0.25), cy + rh * (rand() * 0.5 - 0.1), Math.sin(a) * rw * (0.55 + rand() * 0.25)];
      s.tube(from, to, shape.girth * 0.5, shape.girth * 0.16, 5, SOLID, BARKC);
    }
  }
  // The far levels draw every few of the near level's cards, larger: the crown keeps its shape
  // when a tree changes level, instead of every leaf jumping to a new place.
  const cards = crownCards(shape, seed);
  const every = Math.max(1, Math.round(LOD[0].cards / L.cards));
  const grow = L.size / LOD[0].size;
  for (let i = Math.floor(every / 2); i < cards.length; i += every) {
    const k = cards[i];
    s.card(k.c, k.face, k.size * grow, k.n, k.col, k.spin);
  }
  return s.geometry();
}

/**
 * @returns {Promise<{material: MeshStandardMaterial, shapes: BufferGeometry[][], dispose: () => void}>}
 *   shapes[shape][level]: level 0 near, 1 middle distance, 2 far
 */
export async function makeTreeKit(anisotropy = 8) {
  const map = await makeAtlas(anisotropy);
  const material = new MeshStandardMaterial({
    map,
    vertexColors: true,
    alphaTest: CUTOFF,
    alphaToCoverage: true,
    side: DoubleSide,
    roughness: 0.86,
    metalness: 0,
  });
  // A leaf card is lit the same from both of its faces: the crown is one volume.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n\tnormal = normalize( vNormal );');
  };
  material.customProgramCacheKey = () => 'tree-cards';
  const shapes = SHAPES.map((shape, i) => LOD.map((_, level) => buildTree(shape, level, 1000 + i * 17)));
  return {
    material,
    shapes,
    count: SHAPES.length,
    dispose() {
      map.dispose();
      material.dispose();
      for (const levels of shapes) for (const g of levels) g.dispose();
    },
  };
}
