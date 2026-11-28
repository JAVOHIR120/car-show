// The monuments: madrasas, mosques and mausoleums, from what the mappers drew. Footprints,
// courtyards and the height of every part are the map's; the dressing is ours: the great portal
// slabs are opened into arched niches, a stack of mapped rings becomes one smooth dome on its
// drum, a thin tall cylinder becomes a minaret.
import { Color, MeshStandardMaterial, ShapeUtils, Vector2 } from 'three';
import { Batch, walls, polygon, ringCentre, triFacing, ringStrip } from './geom.js';
import { BUILDING, SHAPE } from './cityData.js';

const TAN = new Color('#c2a274');
const ROOF = new Color('#b39468');
const SHADE = new Color('#8d7653'); // the back of a niche
const DOOR = new Color('#2a1d13');
const WHITE = new Color('#ffffff');

/** Pointed arch outline in a face's own plane: s across, y up. From the left foot to the right. */
function archOutline(s0, s1, spring, apex, steps = 10) {
  const sm = (s0 + s1) / 2;
  const half = (s1 - s0) / 2;
  const rise = apex - spring;
  const pts = [[s0, 0], [s0, spring]];
  const bez = (p0, c1, c2, p3, t) => {
    const u = 1 - t;
    return u * u * u * p0 + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * p3;
  };
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    pts.push([bez(s0, s0, sm - half * 0.42, sm, t), bez(spring, spring + rise * 0.58, apex - rise * 0.16, apex, t)]);
  }
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    pts.push([bez(sm, sm + half * 0.42, s1, s1, t), bez(apex, apex - rise * 0.16, spring + rise * 0.58, spring, t)]);
  }
  pts.push([s1, 0]);
  return pts;
}

/**
 * One face of a portal slab, opened into a niche: the tiled frame around the arch, the reveal
 * going into the wall, the back wall and a door.
 * @param a,b the face's corners on the ground [x, z]; n its outward normal [x, z]
 */
function portalFace(B, a, b, n, y0, h) {
  const W = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const tx = (b[0] - a[0]) / W;
  const tz = (b[1] - a[1]) / W;
  const wide = W * 0.58;
  const s0 = (W - wide) / 2;
  const s1 = s0 + wide;
  const depth = Math.min(4.4, W * 0.26);
  const arch = archOutline(s0, s1, h * 0.5, h * 0.84);
  const at = (s, y, back = 0) => [a[0] + tx * s - n[0] * back, y0 + y, a[1] + tz * s - n[1] * back];

  // the frame: the face with the arch cut out of it (one concave outline, no hole)
  const outline = [[0, 0], ...arch, [W, 0], [W, h], [0, h]];
  const faces = ShapeUtils.triangulateShape(outline.map(([s, y]) => new Vector2(s, y)), []);
  let base = B.mosaic.vertexCount;
  for (const [s, y] of outline) {
    const p = at(s, y);
    B.mosaic.v(p[0], p[1], p[2], n[0], 0, n[1], s / 4, y / 4);
  }
  for (const f of faces) triFacing(B.mosaic, base + f[0], base + f[1], base + f[2], n[0], 0, n[1]);

  // the reveal: the arch outline swept into the wall, facing the middle of the opening
  let run = 0;
  for (let k = 0; k < arch.length - 1; k++) {
    const [sa, ya] = arch[k];
    const [sb, yb] = arch[k + 1];
    const len = Math.hypot(sb - sa, yb - ya);
    if (len < 1e-4) continue;
    // travelling up the left side and over the top, the opening is on the right
    const ns = (yb - ya) / len;
    const ny = -(sb - sa) / len;
    const N = [tx * ns, ny, tz * ns];
    base = B.mosaic.vertexCount;
    const corners = [at(sa, ya), at(sb, yb), at(sb, yb, depth), at(sa, ya, depth)];
    const uvs = [[run / 4, 0], [(run + len) / 4, 0], [(run + len) / 4, depth / 4], [run / 4, depth / 4]];
    corners.forEach((p, i) => B.mosaic.v(p[0], p[1], p[2], N[0], N[1], N[2], uvs[i][0], uvs[i][1]));
    triFacing(B.mosaic, base, base + 1, base + 2, N[0], N[1], N[2]);
    triFacing(B.mosaic, base, base + 2, base + 3, N[0], N[1], N[2]);
    run += len;
  }

  // the back wall of the niche, in shade, and its door
  const fill = (outlinePts, back, col) => {
    const tris = ShapeUtils.triangulateShape(outlinePts.map(([s, y]) => new Vector2(s, y)), []);
    const first = B.brick.vertexCount;
    for (const [s, y] of outlinePts) {
      const p = at(s, y, back);
      B.brick.v(p[0], p[1], p[2], n[0], 0, n[1], s / 2, y / 2, col);
    }
    for (const f of tris) triFacing(B.brick, first + f[0], first + f[1], first + f[2], n[0], 0, n[1]);
  };
  fill(arch, depth, SHADE);
  const sm = (s0 + s1) / 2;
  const door = wide * 0.19;
  fill(archOutline(sm - door, sm + door, h * 0.2, h * 0.3, 6), depth - 0.06, DOOR);
}

/** A minaret: a shaft that narrows a little, a flaring gallery under a plain crown. */
function minaret(B, p) {
  const [cx, cz] = ringCentre(p.outer);
  let r = 0;
  for (let i = 0; i < p.outer.length; i += 2) r += Math.hypot(p.outer[i] - cx, p.outer[i + 1] - cz);
  r /= p.outer.length / 2;
  const h = p.h;
  const turns = Math.max(3, Math.round((2 * Math.PI * r) / 2));
  const gallery = h - 2.1;
  ringStrip(B.minaret, cx, cz, p.minH, r, gallery, r * 0.84, 24, turns, 0, (gallery - p.minH) / 2);
  const bandTurns = Math.max(2, Math.round((2 * Math.PI * r * 1.3) / 3));
  ringStrip(B.band, cx, cz, gallery, r * 0.84, gallery + 1.3, r * 1.34, 24, bandTurns, 0, 1);
  ringStrip(B.brick, cx, cz, gallery + 1.3, r * 1.34, h, r * 1.34, 24, turns, 0, 0.4, TAN);
  // the crown's flat top
  const base = B.brick.vertexCount;
  B.brick.v(cx, h, cz, 0, 1, 0, 0, 0, ROOF);
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2;
    B.brick.v(cx + Math.cos(a) * r * 1.34, h, cz + Math.sin(a) * r * 1.34, 0, 1, 0, Math.cos(a), Math.sin(a), ROOF);
  }
  for (let k = 0; k < 24; k++) B.brick.triUp(base, base + 1 + k, base + 1 + ((k + 1) % 24));
}

/** Radius of a dome, as a share of its drum's, at height t (0 base, 1 tip). */
function domeProfile(t) {
  const swell = 1.03 + 0.1 * Math.sin(Math.PI * Math.min(1, t / 0.5));
  return swell * Math.pow(Math.max(0, Math.cos(Math.pow(t, 1.15) * (Math.PI / 2))), 0.82);
}

/**
 * A Timurid dome on its drum: swelling a little past the drum, then drawing in to a point.
 * `ribbed` flutes it like the Gur-e-Amir. Normals come from the surface itself, so there is no
 * seam where the tiles wrap round.
 */
function dome(B, d) {
  const R = d.r;
  const H = d.top - d.base;
  const ribs = d.ribbed ? Math.max(16, Math.round((2 * Math.PI * R) / 0.85)) : 0;
  const segments = ribs ? ribs * 4 : 40;
  const rings = 16;
  const point = (phi, t) => {
    let r = R * domeProfile(t);
    if (ribs) r *= 1 + 0.05 * (1 - t * t * t) * (Math.pow(Math.abs(Math.cos((ribs * phi) / 2)), 1.4) - 0.55);
    return [d.x + Math.cos(phi) * r, d.base + H * t, d.z + Math.sin(phi) * r];
  };
  const base = B.dome.vertexCount;
  const uRep = Math.max(4, Math.round((2 * Math.PI * R) / 2.4));
  const vRep = Math.max(2, Math.round((H * 1.3) / 2.4));
  const e = 1e-3;
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    for (let k = 0; k <= segments; k++) {
      const phi = (k / segments) * Math.PI * 2;
      const p = point(phi, t);
      let nx = 0;
      let ny = 1;
      let nz = 0;
      if (j < rings) {
        const a = point(phi + e, t);
        const b = point(phi - e, t);
        const c = point(phi, Math.min(1, t + e));
        const q = point(phi, Math.max(0, t - e));
        const ux = a[0] - b[0];
        const uy = a[1] - b[1];
        const uz = a[2] - b[2];
        const vx = c[0] - q[0];
        const vy = c[1] - q[1];
        const vz = c[2] - q[2];
        nx = vy * uz - vz * uy;
        ny = vz * ux - vx * uz;
        nz = vx * uy - vy * ux;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l;
        ny /= l;
        nz /= l;
        // outwards: away from the axis (or up, at the very top)
        if (nx * Math.cos(phi) + nz * Math.sin(phi) + ny * 0.2 < 0) {
          nx = -nx;
          ny = -ny;
          nz = -nz;
        }
      }
      B.dome.v(p[0], p[1], p[2], nx, ny, nz, (k / segments) * uRep, t * vRep);
    }
  }
  const row = segments + 1;
  for (let j = 0; j < rings; j++) {
    for (let k = 0; k < segments; k++) {
      const i = base + j * row + k;
      const phi = ((k + 0.5) / segments) * Math.PI * 2;
      const N = [Math.cos(phi), 0.6, Math.sin(phi)];
      triFacing(B.dome, i, i + 1, i + row, N[0], N[1], N[2]);
      if (j < rings - 1) triFacing(B.dome, i + 1, i + row + 1, i + row, N[0], N[1], N[2]);
    }
  }
  // the collar where dome meets drum
  ringStrip(B.band, d.x, d.z, d.base - 0.9, R * 1.05, d.base + 0.05, R * 1.05, Math.min(segments, 48), Math.max(3, Math.round((2 * Math.PI * R) / 3)), 0, 1);
  // gilded finial: two bulbs on a spike
  const k = Math.min(1.35, Math.max(0.55, R / 4.5));
  const y = d.top - 0.25;
  ringStrip(B.gold, d.x, d.z, y, 0.1 * k, y + 0.38 * k, 0.36 * k, 12, 1, 0, 1);
  ringStrip(B.gold, d.x, d.z, y + 0.38 * k, 0.36 * k, y + 0.78 * k, 0.09 * k, 12, 1, 0, 1);
  ringStrip(B.gold, d.x, d.z, y + 0.78 * k, 0.09 * k, y + 1.02 * k, 0.24 * k, 12, 1, 0, 1);
  ringStrip(B.gold, d.x, d.z, y + 1.02 * k, 0.24 * k, y + 1.3 * k, 0.07 * k, 12, 1, 0, 1);
  ringStrip(B.gold, d.x, d.z, y + 1.3 * k, 0.07 * k, y + 2.3 * k, 0.012, 12, 1, 0, 1);
}

/** Walls and flat top of one prism (a mapped part, or a monument mapped only as an outline). */
function prism(B, p) {
  const y0 = p.minH || 0;
  const y1 = p.h;
  if (y1 - y0 < 0.3) return;
  if (p.shape === SHAPE.minaret) {
    minaret(B, p);
    return;
  }
  const rings = [[p.outer, true], ...p.holes.map((h) => [h, false])];
  for (const [ring, solidInside] of rings) {
    if (p.shape === SHAPE.drum) {
      walls(B.band, ring, y0, y1, { metric: 3, metricV: 1.5, solidInside });
    } else if (y1 - y0 >= 20) {
      // a great slab: tiled all over, its outward face opened into a niche
      walls(B.mosaic, ring, y0, y1, {
        metric: 4,
        solidInside,
        skip: (i, a, b, n) => {
          if (!solidInside || p.portal !== i + 1) return false;
          portalFace(B, a, b, n, y0, y1 - y0);
          return true;
        },
      });
    } else {
      // a wing: a row of arched niches, in two storeys when it is tall enough
      const storeys = y1 - y0 < 9.5 ? 1 : 2;
      walls(B.arcade, ring, y0, y1, { bay: 4.6, storey: (y1 - y0) / storeys, solidInside, blankU: 0.04 });
    }
  }
  polygon(B.brick, p.outer, p.holes, y1, 2, ROOF);
}

/**
 * @returns {{meshes: import('three').Mesh[], materials: import('three').Material[], triangles: number}}
 */
export function buildLandmarks(data, T, ringInScan = () => false, inScan = () => false) {
  const B = {
    arcade: new Batch(),
    mosaic: new Batch(),
    brick: new Batch(true),
    band: new Batch(),
    minaret: new Batch(),
    dome: new Batch(),
    gold: new Batch(),
  };
  // where a real scan stands, the monument is the scan
  for (const p of data.parts) if (!ringInScan(p.outer)) prism(B, p);
  for (const b of data.buildings) if (b.kind === BUILDING.historic && !b.hasParts && !ringInScan(b.outer)) prism(B, { ...b, shape: SHAPE.box, minH: 0, portal: 0 });
  for (const d of data.domes) if (!inScan(d.x, d.z)) dome(B, d);

  const mats = {
    arcade: new MeshStandardMaterial({ map: T.arcade, roughness: 0.84 }),
    mosaic: new MeshStandardMaterial({ map: T.mosaic, roughness: 0.5 }),
    brick: new MeshStandardMaterial({ map: T.brick, vertexColors: true, roughness: 0.9 }),
    band: new MeshStandardMaterial({ map: T.band, roughness: 0.42 }),
    minaret: new MeshStandardMaterial({ map: T.minaret, roughness: 0.6 }),
    dome: new MeshStandardMaterial({ map: T.dome, color: WHITE, roughness: 0.24 }),
    gold: new MeshStandardMaterial({ color: '#d8b04a', metalness: 1, roughness: 0.3 }),
  };
  const meshes = [];
  let triangles = 0;
  for (const [key, batch] of Object.entries(B)) {
    const m = batch.mesh(mats[key], { cast: true, receive: true, name: `landmark:${key}` });
    if (!m) continue;
    triangles += batch.triangles;
    meshes.push(m);
  }
  return { meshes, materials: Object.values(mats), triangles };
}
