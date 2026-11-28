// Turns an OpenStreetMap extract (Overpass JSON, `out body geom`) into the compact city file the
// ride loads: real building footprints with heights, the real road network with its names,
// parks, water, walls, and the landmark parts the mappers drew (portals, minarets, domes).
//
//   node tools/city/build-city.mjs            -> public/city/samarkand.json  (+ a report)
//
// Source: assets-src/city/samarkand_<n>.osm.json, the whole city in four quarters, fetched by
// tools/city/fetch-city.sh.
// Map data © OpenStreetMap contributors, Open Database Licence (ODbL).
//
// Axes: +X east, +Z south (so north is -Z), metres from the middle of the Registan square.
// Everything is written as integer decimetres; rings are a start point and deltas.
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_DIR = join(root, 'assets-src/city');
const OUT = join(root, 'public/city/samarkand.json');

export const ORIGIN = { lat: 39.6547, lon: 66.9757 }; // the Registan square
const KX = Math.cos((ORIGIN.lat * Math.PI) / 180) * 111320;
const KZ = 110574;
const project = (p) => [(p.lon - ORIGIN.lon) * KX, -(p.lat - ORIGIN.lat) * KZ];
// The ride's world: what was downloaded, less a margin where ways are cut off.
const BOUNDS = (() => {
  // the whole city, as fetched (tools/city/fetch-city.sh)
  const [x0, z1] = project({ lat: 39.6, lon: 66.88 });
  const [x1, z0] = project({ lat: 39.72, lon: 67.06 });
  return { minX: x0, maxX: x1, minZ: z0, maxZ: z1 };
})();

// --- small geometry kit ---------------------------------------------------------------------
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function ringArea(r) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}
function centroid(r) {
  let x = 0;
  let z = 0;
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const f = r[j][0] * r[i][1] - r[i][0] * r[j][1];
    x += (r[j][0] + r[i][0]) * f;
    z += (r[j][1] + r[i][1]) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-9) return r[0];
  return [x / (3 * a), z / (3 * a)];
}
function inRing(p, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i];
    const b = r[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}
function distToSegment(p, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dz);
}
/** Open a closed way (drop the repeated last point) and drop repeated points. */
function cleanRing(pts) {
  const out = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 0.05) out.push(p);
  if (out.length > 1 && dist(out[0], out[out.length - 1]) < 0.05) out.pop();
  return out;
}
/** Douglas-Peucker on an open line. */
function simplifyLine(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(pts[i], pts[a], pts[b]);
      if (d > worst) [worst, at] = [d, i];
    }
    if (worst > tol) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
function simplifyRing(r, tol) {
  if (r.length <= 4) return r;
  const s = simplifyLine([...r, r[0]], tol);
  s.pop();
  return s.length >= 3 ? s : r;
}
const roundness = (r) => {
  let per = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) per += dist(r[i], r[j]);
  return (4 * Math.PI * Math.abs(ringArea(r))) / (per * per);
};
function bbox(r) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of r) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, maxX, minZ, maxZ };
}
/** Stitch the member ways of a multipolygon into closed rings. */
function stitch(lines) {
  const left = lines.map((l) => l.slice());
  const rings = [];
  while (left.length) {
    let cur = left.pop();
    let grew = true;
    while (grew && dist(cur[0], cur[cur.length - 1]) > 0.05) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const l = left[i];
        const end = cur[cur.length - 1];
        if (dist(end, l[0]) < 0.05) cur = cur.concat(l.slice(1));
        else if (dist(end, l[l.length - 1]) < 0.05) cur = cur.concat(l.slice(0, -1).reverse());
        else if (dist(cur[0], l[l.length - 1]) < 0.05) cur = l.slice(0, -1).concat(cur);
        else if (dist(cur[0], l[0]) < 0.05) cur = l.slice(1).reverse().concat(cur);
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    const ring = cleanRing(cur);
    if (ring.length >= 3 && dist(cur[0], cur[cur.length - 1]) < 0.05) rings.push(ring);
  }
  return rings;
}
/** Seeded 0..1 from an integer (the OSM id): the same city on every build. */
function rnd(seed, salt = 0) {
  let h = (seed ^ (salt * 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const metres = (v) => {
  if (v == null) return NaN;
  const m = String(v).replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
};

/** Uniform grid over rings or points, for the clearance tests. */
class Grid {
  constructor(cell) {
    this.cell = cell;
    this.map = new Map();
  }
  _key(ix, iz) {
    return ix * 100003 + iz;
  }
  insertBox(b, item) {
    const c = this.cell;
    for (let ix = Math.floor(b.minX / c); ix <= Math.floor(b.maxX / c); ix++) {
      for (let iz = Math.floor(b.minZ / c); iz <= Math.floor(b.maxZ / c); iz++) {
        const k = this._key(ix, iz);
        if (!this.map.has(k)) this.map.set(k, []);
        this.map.get(k).push(item);
      }
    }
  }
  near(x, z, r) {
    const c = this.cell;
    const out = new Set();
    for (let ix = Math.floor((x - r) / c); ix <= Math.floor((x + r) / c); ix++) {
      for (let iz = Math.floor((z - r) / c); iz <= Math.floor((z + r) / c); iz++) {
        const list = this.map.get(this._key(ix, iz));
        if (list) for (const it of list) out.add(it);
      }
    }
    return out;
  }
}

// --- read -----------------------------------------------------------------------------------
// The quarters overlap along their seams: every element once.
const elements = [];
let osmDate = '';
{
  const seen = new Set();
  const files = readdirSync(SRC_DIR).filter((f) => /^samarkand_\d+\.osm\.json$/.test(f)).sort();
  if (!files.length) throw new Error('no map files: run tools/city/fetch-city.sh first');
  for (const f of files) {
    const part = JSON.parse(readFileSync(join(SRC_DIR, f), 'utf8'));
    osmDate = String(part.osm3s?.timestamp_osm_base || osmDate).slice(0, 10);
    for (const e of part.elements) {
      const key = e.type[0] + e.id;
      if (seen.has(key)) continue;
      seen.add(key);
      elements.push(e);
    }
  }
  console.log(`read           ${files.length} files, ${elements.length} elements`);
}
const nameOf = (t) => t['name:uz'] || t.name || t['name:en'] || t['name:ru'] || '';

/** Outer rings with their holes, from a way or a multipolygon relation. */
function polygonsOf(e) {
  if (e.type === 'way') {
    if (!e.geometry || e.geometry.length < 4) return [];
    const pts = e.geometry.map(project);
    if (dist(pts[0], pts[pts.length - 1]) > 0.05) return [];
    const ring = cleanRing(pts);
    return ring.length >= 3 ? [{ outer: ring, holes: [] }] : [];
  }
  const lines = (role) => e.members.filter((m) => m.type === 'way' && m.role === role && m.geometry).map((m) => m.geometry.map(project));
  const outers = stitch(lines('outer'));
  const inners = stitch(lines('inner'));
  return outers.map((outer) => ({ outer, holes: inners.filter((h) => inRing(h[0], outer)) }));
}

// Kinds of building, as the ride styles them.
const KIND = { house: 0, block: 1, civic: 2, historic: 3, shed: 4, church: 5 };
const HISTORIC_NAME = /madrasa|maqbara|masjid|majmua|mausoleum|mosque|registon|gumbaz|xonaqo|мавзолей|медресе|мечеть|ханака|bibi.?xonim|go.?ri amir|shohi.?zinda|chorsu/i;
function kindOf(t, area, levels) {
  const b = t.building;
  if (/church|cathedral|chapel|synagogue/.test(b) || /cherkov|собор|храм|sinagog/i.test(nameOf(t))) return KIND.church;
  if (b === 'mosque' || t.historic || HISTORIC_NAME.test(nameOf(t)) || t.amenity === 'place_of_worship') return KIND.historic;
  if (/garage|shed|industrial|warehouse|hangar|roof|service|kiosk/.test(b)) return KIND.shed;
  if (/apartments|dormitory|hotel|residential/.test(b) || levels >= 4) return KIND.block;
  if (/university|school|college|hospital|public|civic|government|commercial|retail|office|kindergarten|train_station|supermarket/.test(b)) return KIND.civic;
  if (b === 'house' || b === 'detached') return KIND.house;
  // "yes": by size. The old town's courtyard houses are small; anything large is a public or
  // apartment building.
  if (area > 900) return KIND.civic;
  if (area > 420) return levels >= 3 ? KIND.block : KIND.civic;
  return KIND.house;
}
function heightOf(t, kind, area, id) {
  const h = metres(t.height);
  if (h > 1) return h;
  const levels = metres(t['building:levels']);
  if (levels >= 1) return levels * 3.1 + (kind === KIND.house ? 1.2 : 0.8);
  const r = rnd(id, 1);
  switch (kind) {
    case KIND.house:
      return area < 60 ? 3.1 + r * 0.8 : 3.6 + r * 2.6; // one storey, some with a second
    case KIND.shed:
      return 3 + r * 1.5;
    case KIND.block:
      return [9.9, 13, 16.1, 16.1, 28.5][Math.floor(r * 5)];
    case KIND.civic:
      return area > 2500 ? 9 + r * 6 : 6.5 + r * 5.5;
    case KIND.church:
      return 12 + r * 6;
    default:
      return 7 + r * 5; // historic without a mapped height
  }
}

const buildings = []; // { id, kind, h, outer, holes, name, hasParts }
// Buildings drawn in their own style, matched against photographs (see README): the Samarkand
// State Institute of Foreign Languages (Bo'stonsaroy ko'chasi 93) across the roundabout from the
// Amir Temur statue, a Soviet neoclassical front with corner pavilions and a portico.
const NEOCLASSICAL = new Map([[779926476, 13]]);
// Its outline on the map lies about 20 m south-east of the building and takes in the low wing
// beside it. Here the front block is redrawn from aerial imagery and from a photograph taken by
// the statue (a front of 72.5 m from the north corner to the building next door, 16 m deep),
// and the low wing is added on its own.
const OUTLINE_FIX = new Map([[779926476, [[-926.1, 603.1], [-886.1, 542.6], [-872.8, 551.4], [-912.5, 611.5]]]]);
const EXTRA_BUILDINGS = [{ id: 779926477, kind: KIND.civic, h: 11.2, outer: [[-872.8, 551.4], [-827.3, 572.1], [-835.0, 583.8], [-880.5, 563.1]], hip: true }];
const parts = []; // { id, h, minH, outer, holes, name }
for (const e of elements) {
  const t = e.tags;
  if (!t || (e.type !== 'way' && e.type !== 'relation')) continue;
  if (t['building:part'] && t['building:part'] !== 'no') {
    for (const p of polygonsOf(e)) {
      const h = metres(t.height);
      if (!(h > 0.5)) continue; // marker parts of 0.1 m and the like
      parts.push({ id: e.id, h, minH: metres(t.min_height) || 0, outer: p.outer, holes: p.holes, name: nameOf(t) });
    }
  } else if (t.building && t.building !== 'no') {
    for (const p of polygonsOf(e)) {
      if (OUTLINE_FIX.has(e.id)) p.outer = OUTLINE_FIX.get(e.id).map((q) => [...q]);
      const area = Math.abs(ringArea(p.outer)) - p.holes.reduce((s, h) => s + Math.abs(ringArea(h)), 0);
      if (area < 6) continue;
      const kind = kindOf(t, area, metres(t['building:levels']) || 0);
      buildings.push({ id: e.id, kind, h: NEOCLASSICAL.get(e.id) ?? heightOf(t, kind, area, e.id), outer: p.outer, holes: p.holes, name: nameOf(t), area, neo: NEOCLASSICAL.has(e.id) });
    }
  }
}

for (const x of EXTRA_BUILDINGS) buildings.push({ ...x, holes: [], name: '', area: Math.abs(ringArea(x.outer)), neo: false });

// A building drawn in parts shows its parts, not its outline (the Simple 3D Buildings rule).
// The outline still stops the car. The parts take the outline's kind and name.
const outlineGrid = new Grid(60);
for (const b of buildings) outlineGrid.insertBox(bbox(b.outer), b);
for (const p of parts) {
  const c = centroid(p.outer);
  p.kind = KIND.historic;
  for (const b of outlineGrid.near(c[0], c[1], 1)) {
    if (inRing(c, b.outer) || inRing(p.outer[0], b.outer)) {
      b.hasParts = true;
      p.kind = b.kind;
      p.parent = b;
      if (!p.name) p.name = b.name;
      break;
    }
  }
}

// --- landmarks: what the round parts are ------------------------------------------------------
// The mappers drew domes as stacks of ever smaller cylinders, minarets as thin tall ones. The
// ride draws a stack as one smooth dome on its drum.
const SHAPE = { box: 0, drum: 1, minaret: 2 };
const domes = []; // { x, z, r, base, top, ribbed }
{
  const round = parts.filter((p) => p.outer.length >= 7 && roundness(p.outer) > 0.9 && !p.holes.length);
  for (const p of round) {
    p.c = centroid(p.outer);
    const b = bbox(p.outer);
    p.r = (b.maxX - b.minX + (b.maxZ - b.minZ)) / 4;
  }
  const used = new Set();
  for (const p of round) {
    if (used.has(p)) continue;
    const stack = round.filter((q) => !used.has(q) && dist(q.c, p.c) < 1.3).sort((a, b) => b.r - a.r);
    for (const q of stack) used.add(q);
    const big = stack[0];
    const top = Math.max(...stack.map((q) => q.h));
    if (stack.length >= 3) {
      // drum = the widest ring; everything above its height is the dome
      big.shape = SHAPE.drum;
      for (const q of stack.slice(1)) q.drop = true;
      domes.push({ x: big.c[0], z: big.c[1], r: big.r, base: big.h, top: top + 0.4, ribbed: stack.length >= 6 && big.r > 4.2 ? 1 : 0 });
    } else if (big.r < 2.3 && big.h > 14) {
      for (const q of stack) q.shape = SHAPE.minaret;
    } else if (big.r >= 2.3 && big.kind === KIND.historic) {
      // a lone round part: its mapped height is the top of its dome
      for (const q of stack.slice(1)) q.drop = true;
      const rise = Math.min(big.r * 1.25, big.h * 0.42);
      domes.push({ x: big.c[0], z: big.c[1], r: big.r, base: big.h - rise, top: big.h, ribbed: big.r > 3.6 ? 1 : 0 });
      big.shape = SHAPE.drum;
      big.h -= rise;
    }
  }
}
const keptParts = parts.filter((p) => !p.drop);

// Portals: the tall slabs of a madrasa or a mosque. The ride opens the outward long face of each
// into an arched niche. The face is named by the index of its first corner.
for (const p of keptParts) {
  if (p.shape || p.kind !== KIND.historic || p.h < 21 || !p.parent) continue;
  const ring = simplifyRing(p.outer, 0.6);
  if (ring.length < 4 || ring.length > 8) continue;
  const centre = centroid(p.parent.outer);
  const own = centroid(ring);
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = dist(a, b);
    if (len < 9) continue;
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // outward: the face further from the middle of the whole building than the slab's own middle
    const out = dist(mid, centre) - dist(own, centre);
    const score = len * (out > 0.5 ? 1 : 0);
    if (score > bestScore) [bestScore, best] = [score, i];
  }
  if (best >= 0) {
    p.outer = ring;
    p.portal = best + 1; // 0 = none
  }
}

// --- roads ----------------------------------------------------------------------------------
const ROAD = { primary: 0, secondary: 1, tertiary: 2, residential: 3, service: 4, pedestrian: 5, footway: 6, steps: 7 };
const ROAD_KIND = {
  motorway: 0, trunk: 0, primary: 0, primary_link: 0,
  secondary: 1, secondary_link: 1,
  tertiary: 2, tertiary_link: 2,
  residential: 3, unclassified: 3, living_street: 3,
  service: 4, track: 4,
  pedestrian: 5,
  footway: 6, path: 6, bridleway: 6, cycleway: 6,
  steps: 7,
};
const ROAD_WIDTH = [15, 12, 9.5, 6.5, 4.2, 6, 2.2, 2.4];
const names = [];
const nameIndex = new Map();
const nameId = (s) => {
  if (!s) return -1;
  if (!nameIndex.has(s)) {
    nameIndex.set(s, names.length);
    names.push(s);
  }
  return nameIndex.get(s);
};
const roads = []; // { kind, width, name, pts, area }
const plazas = []; // pedestrian areas
// Matched against the photograph from the Amir Temur statue: the lane mapped across the south-west
// end of the institute (its front runs on to the building next door there) and the two paths
// across the statue's lawn (laid since, or mapped wrongly) are left out.
const ROAD_SHIFT = new Map();
// The footway mapped round the statue runs where the photograph has the fountain channel.
const DROP_WAYS = new Set([1191285887, 1193395582, 340138998, 314266898]);
for (const e of elements) {
  const t = e.tags;
  if (e.type !== 'way' || !t?.highway || !e.geometry || DROP_WAYS.has(e.id)) continue;
  const kind = ROAD_KIND[t.highway];
  if (kind === undefined) continue;
  const pts = e.geometry.map(project);
  const shift = ROAD_SHIFT.get(e.id);
  if (shift) {
    for (const p of pts) {
      if (!shift.points.some((q) => dist(q, p) < 1)) continue;
      p[0] += shift.dx;
      p[1] += shift.dz;
    }
  }
  if (t.area === 'yes' && dist(pts[0], pts[pts.length - 1]) < 0.05) {
    plazas.push({ kind: 3, ring: simplifyRing(cleanRing(pts), 0.25) });
    continue;
  }
  let width = metres(t.width);
  const lanes = metres(t.lanes);
  if (!(width > 1)) width = lanes >= 1 && kind <= 3 ? lanes * 3.5 + 1 : ROAD_WIDTH[kind];
  // a long footway with no width given is a promenade (the boulevards' central alleys are
  // five or six metres of paving), not a garden path
  if (kind === 6 && !(metres(t.width) > 1) && pts.slice(1).reduce((sum, q, i) => sum + dist(q, pts[i]), 0) >= 150) width = 5.2;
  if (kind <= 2) width = Math.max(width, ROAD_WIDTH[kind] * 0.75);
  const line = simplifyLine(cleanLine(pts), kind >= 5 ? 0.35 : 0.2);
  if (line.length < 2) continue;
  // A long way goes in as pieces of at most 300 m: the ride builds the city square by square
  // around the car, and a piece belongs to the square its middle lies in.
  let piece = [line[0]];
  let run = 0;
  const flush = () => {
    if (piece.length >= 2) roads.push({ id: e.id * 16 + (roads.length % 16), kind, width, name: nameId(nameOf(t)), pts: piece, oneway: t.oneway === 'yes' });
  };
  for (let i = 1; i < line.length; i++) {
    const d = dist(line[i - 1], line[i]);
    if (run + d > 300 && piece.length >= 2) {
      flush();
      piece = [line[i - 1]];
      run = 0;
    }
    piece.push(line[i]);
    run += d;
  }
  flush();
}
function cleanLine(pts) {
  const out = [];
  for (const p of pts) if (!out.length || dist(out[out.length - 1], p) > 0.05) out.push(p);
  return out;
}

// --- areas: green, water, squares, car parks ---------------------------------------------------
const AREA = { park: 0, wood: 1, water: 2, plaza: 3, parking: 4, pitch: 5, grave: 6, fountain: 7, lawn: 8, granite: 9, paved: 10 };
const areas = [...plazas];
for (const e of elements) {
  const t = e.tags;
  if (!t || (e.type !== 'way' && e.type !== 'relation') || t.building || t['building:part']) continue;
  let kind = -1;
  if (t.amenity === 'fountain') kind = AREA.fountain;
  else if (/^(park|garden)$/.test(t.leisure) || /^(grass|village_green|recreation_ground|meadow|flowerbed)$/.test(t.landuse) || t.natural === 'grassland') kind = AREA.park;
  else if (t.natural === 'wood' || t.landuse === 'forest' || t.natural === 'scrub') kind = AREA.wood;
  else if (t.natural === 'water' || t.leisure === 'swimming_pool' || t.landuse === 'basin' || t.amenity === 'fountain') kind = AREA.water;
  else if (t.place === 'square') kind = AREA.plaza;
  else if (t.amenity === 'parking') kind = AREA.parking;
  else if (t.leisure === 'pitch') kind = AREA.pitch;
  else if (t.landuse === 'cemetery') kind = AREA.grave;
  if (kind < 0) continue;
  for (const p of polygonsOf(e)) {
    if (Math.abs(ringArea(p.outer)) < 12) continue;
    areas.push({ kind, ring: simplifyRing(p.outer, 0.4) });
  }
}

// --- walls, waterways -------------------------------------------------------------------------
const walls = [];
// The Registan's enclosure behind the Tilla-Kori madrasa runs nearly straight, a pavement's width
// (about 5 m) from Zargaron ko'chasi, as aerial imagery and the photograph from that street show;
// the map bends it 5 m west onto the road's edge.
const WALL_FIX = new Map([[615792493, [[[-77.7, -113.7], [-72.2, -113.7]]]]]);
for (const e of elements) {
  const t = e.tags;
  if (e.type !== 'way' || !e.geometry || !t) continue;
  if (/^(wall|city_wall|retaining_wall|fence)$/.test(t.barrier || '')) {
    const kind = t.barrier === 'city_wall' ? 1 : t.barrier === 'fence' ? 2 : 0;
    const h = metres(t.height) > 0.5 ? metres(t.height) : kind === 1 ? 7 : kind === 2 ? 1.8 : 2.4;
    const pts = e.geometry.map(project);
    for (const [from, to] of WALL_FIX.get(e.id) ?? []) for (const q of pts) if (dist(q, from) < 1) [q[0], q[1]] = to;
    walls.push({ kind, h, pts: simplifyLine(cleanLine(pts), 0.25) });
  }
}
const streams = [];
for (const e of elements) {
  if (e.type === 'way' && e.tags?.waterway && e.geometry && !e.tags.tunnel) {
    streams.push({ width: /river/.test(e.tags.waterway) ? 9 : /canal/.test(e.tags.waterway) ? 4 : 2, pts: simplifyLine(cleanLine(e.geometry.map(project)), 0.4) });
  }
}

// --- trees and lamps -------------------------------------------------------------------------
// The map has five trees and three tree rows. The rest are PLACED here by rule, not mapped:
// rows along the main streets (as Samarkand has them), and stands in the parks and woods.
const inBounds = (x, z, m = 0) => x > BOUNDS.minX + m && x < BOUNDS.maxX - m && z > BOUNDS.minZ + m && z < BOUNDS.maxZ - m;
const solidGrid = new Grid(40); // building rings
for (const b of buildings) solidGrid.insertBox(bbox(b.outer), b.outer);
for (const p of keptParts) solidGrid.insertBox(bbox(p.outer), p.outer);
const roadGrid = new Grid(40);
for (const r of roads) {
  for (let i = 0; i < r.pts.length - 1; i++) {
    const a = r.pts[i];
    const b = r.pts[i + 1];
    const half = r.width / 2;
    roadGrid.insertBox({ minX: Math.min(a[0], b[0]) - half, maxX: Math.max(a[0], b[0]) + half, minZ: Math.min(a[1], b[1]) - half, maxZ: Math.max(a[1], b[1]) + half }, { r, a, b });
  }
}
// --- the square of the Amir Temur statue ----------------------------------------------------------
// The map has the statue as a point, the footway round it and the roundabout; nothing between.
// Drawn here as a photograph of 2019 from the statue's podium shows it (File:Bustonsaroy Street,
// Samarkand.jpg on Wikimedia Commons), its sizes from aerial imagery: granite out to the footway
// round the statue, a fountain channel along its edge with a jet every three metres, a lawn from
// there to the kerb of the roundabout with crescent beds of flowers, the podium, and paving from
// the roundabout to the front of the institute across it.
const channels = []; // [cx, cz, inner r, outer r, from bearing, to bearing] (bearings in radians)
const noTrees = []; // [x, z, r]: circles where no tree is placed by rule
const noStreetTrees = []; // [x, z, r]: circles where the streets have no trees along them
const noTreeRings = []; // rings where no tree is placed by rule
const squareTrees = []; // [x, z, size]: trees standing where the photograph has them
const beds = []; // [cx, cz, from bearing, to bearing, r at the start, r at the end, width]
const podiums = []; // [x, z, width, depth, height, angle]
{
  // the statue (node 1547127438; the quarters fetched for the city hold no such points)
  const node = { lat: 39.6504713, lon: 66.9649088 };
  {
    const [sx, sz] = project(node);
    const RAD = Math.PI / 180;
    // the channel, from the photograph: its jets stand 3 m apart on a circle of 23.5 m round
    // the statue, by the foot of the marble wall; the dark granite rim is 1.9 m nearer
    const R0 = 21.6;
    const R1 = 24.2;
    noTrees.push([sx, sz, R1 + 1.5]);
    // the roundabout has no trees along it: the lawn on the inside, lamps and paving outside
    noStreetTrees.push([sx, sz, 62]);
    const MID = (R0 + R1) / 2;
    // the lawn runs round from the west by the north to the south-east, where the roundabout is;
    // on the south-west the square opens to the park
    const FROM = -190 * RAD;
    const TO = 100 * RAD;
    const at = (a, r) => [sx + Math.cos(a) * r, sz + Math.sin(a) * r];
    const kerb = (a) => {
      for (let r = R1 + 3; r < 40; r += 0.25) {
        const p = at(a, r);
        for (const s of roadGrid.near(p[0], p[1], 12)) {
          if (s.r.kind > ROAD.residential) continue;
          if (distToSegment(p, s.a, s.b) < s.r.width / 2 + 0.35) return r;
        }
      }
      return 40;
    };
    areas.push({ kind: AREA.granite, ring: Array.from({ length: 72 }, (_, k) => at((k / 72) * Math.PI * 2, R0 + 0.05)) });
    // the lawn, in sectors of ten degrees out to the kerb
    for (let a = FROM; a < TO - 1e-6; a += 10 * RAD) {
      const b = Math.min(TO, a + 10 * RAD);
      const steps = [0, 1, 2, 3].map((k) => a + ((b - a) * k) / 3);
      const ring = [...steps.map((q) => at(q, R1 - 0.1)), ...steps.reverse().map((q) => at(q, kerb(q)))];
      areas.push({ kind: AREA.lawn, ring });
    }
    // the channel stops three metres either side of a path out of the square
    const gaps = [];
    for (const r of roads) {
      if (r.kind < ROAD.pedestrian) continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const p = r.pts[i];
        const q = r.pts[i + 1];
        const dp = dist(p, [sx, sz]) - MID;
        const dq = dist(q, [sx, sz]) - MID;
        if (dp * dq >= 0) continue;
        const t = dp / (dp - dq);
        gaps.push(Math.atan2(p[1] + (q[1] - p[1]) * t - sz, p[0] + (q[0] - p[0]) * t - sx));
      }
    }
    const norm = (a) => {
      while (a < FROM) a += Math.PI * 2;
      while (a >= FROM + Math.PI * 2) a -= Math.PI * 2;
      return a;
    };
    const half = 3.4 / MID;
    const cuts = gaps.map(norm).filter((g) => g > FROM - half && g < TO + half).sort((p, q) => p - q);
    let from = FROM;
    for (const g of cuts) {
      if (g - half > from + 0.05) channels.push([sx, sz, R0, R1, from, g - half]);
      from = Math.max(from, g + half);
    }
    if (TO > from + 0.05) channels.push([sx, sz, R0, R1, from, TO]);
    // crescent beds along the kerb, as the photograph has them: one from about 20 to 52 degrees,
    // the next from 72 to 96, and so on round
    const clear = (a0, a1) => a1 <= TO + 1e-6 && !cuts.some((g) => g > a0 - 8 * RAD && g < a1 + 8 * RAD);
    for (let start = 20 - 52 * 4; start < 100; start += 52) {
      const b0 = start * RAD;
      const b1 = Math.min(start + 32, 98) * RAD;
      if (clear(b0, b1)) {
        let r = 99;
        for (let q = b0; q <= b1 + 1e-6; q += 2 * RAD) r = Math.min(r, kerb(q));
        if (r - 3.6 > R1 + 5) beds.push([sx, sz, b0, b1, r - 3.6, r - 3.6, 2.6]);
      }
    }
    // the podium: a broad granite step and the plinth on it
    podiums.push([sx, sz, 13, 13, 0.9, 38.4 * RAD, 0], [sx, sz, 8, 8, 2.2, 38.4 * RAD, 0]);
    // Where the boulevard's alleys leave the square to the south-west (a photograph from there,
    // File:University Avenue alley 122.jpg): a paved band across their start, and on the lawn
    // between the two eastern alleys the tourist sign, a brown pylon 2.8 m high.
    {
      const ux = -0.551;
      const uz = 0.834;
      const [qx, qz] = [-932.4, 490.0]; // the photograph's standpoint
      const P = (a, b) => [qx + ux * a - uz * b, qz + uz * a + ux * b];
      const band = [P(-5, -18), P(-5, 18), P(11.5, 18), P(11.5, -18)];
      areas.push({ kind: AREA.paved, ring: band });
      noTreeRings.push(band);
      const [gx, gz] = P(12.6, -0.4);
      podiums.push([gx, gz, 0.95, 0.4, 2.8, Math.atan2(uz, ux) + Math.PI / 2, 1], [gx, gz, 1.3, 0.75, 0.22, Math.atan2(uz, ux) + Math.PI / 2, 2]);
    }
    // paving in front of the institute: from its front 22 m out, the length of it and a little more
    const fix = OUTLINE_FIX.get(779926476);
    if (fix) {
      const [w, n] = [fix[0], fix[1]];
      const len = dist(w, n);
      const ux = (w[0] - n[0]) / len;
      const uz = (w[1] - n[1]) / len;
      const ox = -uz;
      const oz = ux;
      // out: away from the building (the side of the front its back corner is not on)
      const back = fix[2];
      const sgn = (back[0] - n[0]) * ox + (back[1] - n[1]) * oz > 0 ? -1 : 1;
      const P = (s, d) => [n[0] + ux * s + ox * d * sgn, n[1] + uz * s + oz * d * sgn];
      const court = [P(-6, 0.2), P(len + 6, 0.2), P(len + 6, 22), P(-6, 22)];
      areas.push({ kind: AREA.paved, ring: court });
      noTreeRings.push(court);
      // the old plane trees in front of it (size code 5: tall), where the photograph has trunks
      squareTrees.push([...P(5.4, 11), 5]);
      // and thujas before its north-east side and the low wing
      const ex = (back[0] - n[0]) / dist(back, n);
      const ez = (back[1] - n[1]) / dist(back, n);
      for (const [a, b] of [[4, 6], [10, 7.5], [24, 7], [33, 6.5]]) squareTrees.push([n[0] + ex * a + ux * -b, n[1] + ez * a + uz * -b, 3]);
    }
  }
}
const plazaRings = areas.filter((a) => a.kind === AREA.plaza || a.kind === AREA.parking || a.kind === AREA.water || a.kind === AREA.pitch || a.kind === AREA.lawn || a.kind === AREA.granite).map((a) => a.ring);
const plazaGrid = new Grid(60);
for (const ring of plazaRings) plazaGrid.insertBox(bbox(ring), ring);
// a fountain stands in an open place: no tree within 22 m of one
const fountains = areas.filter((a) => a.kind === AREA.fountain).map((a) => centroid(a.ring));
function freeSpot(x, z, clear, self = null) {
  if (!inBounds(x, z, 6)) return false;
  for (const f of fountains) if (Math.hypot(f[0] - x, f[1] - z) < 22) return false;
  for (const [cx, cz, r] of noTrees) if (Math.hypot(cx - x, cz - z) < r) return false;
  for (const ring of noTreeRings) if (inRing([x, z], ring)) return false;
  for (const ring of solidGrid.near(x, z, clear + 1)) {
    if (inRing([x, z], ring)) return false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (distToSegment([x, z], ring[j], ring[i]) < clear) return false;
  }
  for (const s of roadGrid.near(x, z, 12)) {
    if (s.r === self) continue;
    const pad = s.r.kind >= 6 ? 0.5 : 1.0;
    if (distToSegment([x, z], s.a, s.b) < s.r.width / 2 + pad) return false;
  }
  for (const ring of plazaGrid.near(x, z, 1)) if (inRing([x, z], ring)) return false;
  return true;
}
const treeGrid = new Grid(8);
const trees = []; // [x, z, size 0..2, 3 conifer, 4 clipped globe]
// the mapped walls and fences, for keeping street trees and lamps off them
const wallGrid = new Grid(30);
for (const w of walls) {
  if (w.kind === 2) continue;
  for (let i = 0; i < w.pts.length - 1; i++) {
    const a = w.pts[i];
    const b = w.pts[i + 1];
    wallGrid.insertBox({ minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minZ: Math.min(a[1], b[1]), maxZ: Math.max(a[1], b[1]) }, [a, b]);
  }
}
function nearWall(x, z, r) {
  for (const [a, b] of wallGrid.near(x, z, r)) if (distToSegment([x, z], a, b) < r) return true;
  return false;
}
function plant(x, z, size, gap) {
  for (const t of treeGrid.near(x, z, gap)) if (Math.hypot(t[0] - x, t[1] - z) < gap) return false;
  const t = [x, z, size];
  trees.push(t);
  treeGrid.insertBox({ minX: x, maxX: x, minZ: z, maxZ: z }, t);
  return true;
}
const lamps = []; // [x, z, heading (decidegrees)]
let mappedTrees = 0;
for (const e of elements) {
  if (e.type === 'node' && e.tags?.natural === 'tree') {
    const [x, z] = project(e);
    if (inBounds(x, z, 4) && plant(x, z, 2, 2)) mappedTrees++;
  } else if (e.type === 'way' && e.tags?.natural === 'tree_row' && e.geometry) {
    const pts = e.geometry.map(project);
    for (let i = 0; i < pts.length - 1; i++) {
      const len = dist(pts[i], pts[i + 1]);
      for (let s = 0; s < len; s += 8) {
        const k = s / len;
        const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k;
        const z = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k;
        if (inBounds(x, z, 4) && plant(x, z, 2, 3)) mappedTrees++;
      }
    }
  }
}
for (const [x, z, size] of squareTrees) plant(x, z, size, 3);
// The row of round clipped trees along the west pavement of Zargaron ko'chasi behind the Registan,
// as the photograph "Wonderful road through Registan" (File: on Wikimedia Commons) and aerial
// imagery have it: 7 m apart, 5.6 m from the street's middle, from the bend by the Tilla-Kori
// madrasa's north corner to where the street turns west.
// The rule leaves that pavement bare (the houses stand close to it). Size code 6: a big clipped ball.
{
  const pieces = roads.filter((r) => Math.floor(r.id / 16) === 615791855);
  for (const r of pieces) {
    let run = 0; // metres along the street
    let next = 0; // where the next tree is due
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const len = dist(a, b);
      if (len < 0.01) continue;
      const ux = (b[0] - a[0]) / len;
      const uz = (b[1] - a[1]) / len;
      for (; next <= run + len; next += 7) {
        const t = next - run;
        const cx = a[0] + ux * t;
        const cz = a[1] + uz * t;
        if (cz < -158 || cz > -86 || cx < -95 || cx > -70) continue; // the bend and the north-south stretch
        const off = 5.6;
        // the west side: of the two offsets, the one farther west
        const [x, z] = uz > 0 ? [cx - uz * off, cz + ux * off] : [cx + uz * off, cz - ux * off];
        let inside = false;
        for (const ring of solidGrid.near(x, z, 2)) {
          if (inRing([x, z], ring)) inside = true;
          for (let k = 0, j = ring.length - 1; k < ring.length && !inside; j = k++) if (distToSegment([x, z], ring[j], ring[k]) < 0.6) inside = true;
        }
        if (!inside) plant(x, z, 6, 3);
      }
      run += len;
    }
  }
}
for (const r of roads) {
  if (r.kind > 2) continue;
  // tertiary streets are lined with clipped globe trees close together (size code 4), the
  // big streets with plane trees
  const spacing = r.kind === 0 ? 11 : r.kind === 2 ? 7.5 : 12.5;
  let along = rnd(r.id, 3) * spacing;
  let lampAlong = rnd(r.id, 4) * 34;
  let side = 1;
  for (let i = 0; i < r.pts.length - 1; i++) {
    const a = r.pts[i];
    const b = r.pts[i + 1];
    const len = dist(a, b);
    if (len < 0.5) continue;
    const dx = (b[0] - a[0]) / len;
    const dz = (b[1] - a[1]) / len;
    for (; along < len; along += spacing * (0.86 + 0.28 * rnd(r.id, trees.length))) {
      for (const s of [-1, 1]) {
        const off = r.width / 2 + 2.6;
        const x = a[0] + dx * along - dz * off * s;
        const z = a[1] + dz * along + dx * off * s;
        // no street tree where a fence or a wall stands close to the kerb (no room for it)
        if (freeSpot(x, z, 1.6, r) && !nearWall(x, z, 2.6) && !noStreetTrees.some(([cx, cz, rr]) => Math.hypot(cx - x, cz - z) < rr)) plant(x, z, r.kind === 0 ? 2 : r.kind === 2 ? 4 : 1 + (rnd(r.id, trees.length + 7) > 0.5 ? 1 : 0), r.kind === 2 ? 5 : 6);
      }
    }
    along -= len;
    for (; lampAlong < len; lampAlong += 34) {
      const off = r.width / 2 + 0.9;
      const x = a[0] + dx * lampAlong - dz * off * side;
      const z = a[1] + dz * lampAlong + dx * off * side;
      if (freeSpot(x, z, 0.6, r) && !nearWall(x, z, 4)) lamps.push([x, z, Math.atan2(-dz * side, -dx * side) ? Math.round((Math.atan2(dz * -side, dx * -side) * 1800) / Math.PI) : 0]);
      side = -side;
    }
    lampAlong -= len;
  }
}
for (const a of areas) {
  if (a.kind !== AREA.park && a.kind !== AREA.wood && a.kind !== AREA.grave) continue;
  const b = bbox(a.ring);
  const per = a.kind === AREA.wood ? 55 : a.kind === AREA.grave ? 220 : 420; // m2 per tree (the paths get rows too)
  const want = Math.min(900, Math.round(Math.abs(ringArea(a.ring)) / per));
  let seed = Math.round(Math.abs(a.ring[0][0] * 31 + a.ring[0][1] * 17));
  for (let k = 0, tries = 0; k < want && tries < want * 6; tries++) {
    const x = b.minX + rnd(seed++, 5) * (b.maxX - b.minX);
    const z = b.minZ + rnd(seed++, 6) * (b.maxZ - b.minZ);
    if (!inRing([x, z], a.ring) || !freeSpot(x, z, 1.6)) continue;
    // a city park: a fifth of its trees are conifers (spruce, thuja), size code 3
    const size = a.kind === AREA.park && rnd(seed++, 9) < 0.22 ? 3 : Math.floor(rnd(seed++, 8) * 3);
    if (plant(x, z, size, a.kind === AREA.wood ? 5 : 6.5)) k++;
  }
}
// Rows of trees along the paths through the parks, as they are planted: big plane trees every
// nine metres or so on both sides of an alley, here and there a conifer.
{
  const parkGrid = new Grid(80);
  for (const a of areas) if (a.kind === AREA.park) parkGrid.insertBox(bbox(a.ring), a.ring);
  const inPark = (x, z) => {
    for (const ring of parkGrid.near(x, z, 1)) if (inRing([x, z], ring)) return true;
    return false;
  };
  for (const r of roads) {
    if (r.kind !== 5 && r.kind !== 6) continue;
    const off = r.width / 2 + 1.7;
    let along = rnd(r.id, 21) * 9;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const len = dist(a, b);
      if (len < 0.5) continue;
      const dx = (b[0] - a[0]) / len;
      const dz = (b[1] - a[1]) / len;
      for (; along < len; along += 8.5 + rnd(r.id, trees.length) * 2) {
        for (const s of [-1, 1]) {
          const x = a[0] + dx * along - dz * off * s;
          const z = a[1] + dz * along + dx * off * s;
          if (!inPark(x, z) || !freeSpot(x, z, 1.4, r)) continue;
          const pick = rnd(r.id, trees.length + 3);
          // young trees along the alleys, with old plane trees among them
          plant(x, z, pick < 0.12 ? 3 : pick < 0.55 ? 1 : 2, 5.5);
        }
      }
      along -= len;
    }
  }
}

// --- the mahalla: courtyard walls, and the trees behind them ----------------------------------
// A street of the old quarters runs between courtyard walls, a gate to every yard, and the
// yards are full of fruit trees. The map has the houses and the streets, hardly a wall and not
// one yard tree: both are PLACED here by rule, where houses stand along a street.
const homeGrid = new Grid(40);
for (const b of buildings) {
  if (b.kind !== KIND.house) continue;
  const c = centroid(b.outer);
  homeGrid.insertBox({ minX: c[0], maxX: c[0], minZ: c[1], maxZ: c[1] }, c);
}
const greenGrid = new Grid(60);
for (const a of areas) if (a.kind === AREA.park || a.kind === AREA.wood || a.kind === AREA.grave) greenGrid.insertBox(bbox(a.ring), a.ring);
function homesNear(x, z, r) {
  let n = 0;
  for (const c of homeGrid.near(x, z, r)) if (Math.hypot(c[0] - x, c[1] - z) < r) n++;
  return n;
}
/** Free of buildings (by `clear`), of every road but `self` (by its class), of squares and parks. */
function yardSpot(x, z, clear, self, mainPad, streetPad) {
  if (!inBounds(x, z, 6)) return false;
  for (const ring of solidGrid.near(x, z, clear + 1)) {
    if (inRing([x, z], ring)) return false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if (distToSegment([x, z], ring[j], ring[i]) < clear) return false;
  }
  for (const s of roadGrid.near(x, z, 14)) {
    if (s.r === self) continue;
    const pad = s.r.kind <= 2 ? mainPad : s.r.kind <= 4 ? streetPad : 0.6;
    if (distToSegment([x, z], s.a, s.b) < s.r.width / 2 + pad) return false;
  }
  for (const ring of plazaGrid.near(x, z, 1)) if (inRing([x, z], ring)) return false;
  for (const ring of greenGrid.near(x, z, 1)) if (inRing([x, z], ring)) return false;
  return true;
}
let yardWallKm = 0;
let yardWalls = 0;
for (const r of roads) {
  if (r.kind > ROAD.residential) continue;
  // behind the verge, the aryk and the pavement on a main street; a verge back from the kerb in a lane
  const off = r.width / 2 + (r.kind <= 2 ? 5.7 : 2);
  for (const side of [-1, 1]) {
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const line = simplifyLine(run, 0.15);
        const len = line.slice(1).reduce((s, p, i) => s + dist(p, line[i]), 0);
        if (len >= 7) {
          // along a main street: the painted street fence (kind 4); in a lane: yard walls (3)
          walls.push({ kind: r.kind <= 2 ? 4 : 3, h: r.kind <= 2 ? 2.6 + rnd(r.id, yardWalls) * 0.4 : 2.1 + rnd(r.id, yardWalls) * 0.5, pts: line });
          yardWalls++;
          yardWallKm += len / 1000;
        }
      }
      run = [];
    };
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const len = dist(a, b);
      if (len < 0.5) continue;
      const dx = (b[0] - a[0]) / len;
      const dz = (b[1] - a[1]) / len;
      const steps = Math.max(1, Math.round(len / 2));
      for (let k = i === 0 ? 0 : 1; k <= steps; k++) {
        const s = (k / steps) * len;
        const x = a[0] + dx * s - dz * off * side;
        const z = a[1] + dz * s + dx * off * side;
        // On the inside of a bend the offset lands on the street's own next stretch: a wall
        // stands at least its full distance from every stretch of its street.
        let own = true;
        for (let j = 0; own && j < r.pts.length - 1; j++) if (j !== i && distToSegment([x, z], r.pts[j], r.pts[j + 1]) < off - 0.05) own = false;
        if (own && homesNear(x, z, 45) >= 2 && yardSpot(x, z, 0.9, r, 5.6, 1.2)) run.push([x, z]);
        else flush();
      }
    }
    flush();
  }
}
let yardTrees = 0;
for (const b of buildings) {
  if (b.kind !== KIND.house) continue;
  const c = centroid(b.outer);
  const n = 1 + Math.floor(rnd(b.id, 11) * 2.6); // one to three
  for (let k = 0; k < n; k++) {
    const ang = rnd(b.id, 13 + k) * Math.PI * 2;
    const d = Math.sqrt(b.area) * 0.5 + 2.6 + rnd(b.id, 17 + k) * 5;
    const x = c[0] + Math.cos(ang) * d;
    const z = c[1] + Math.sin(ang) * d;
    // a trunk stands well inside the yard: its crown may hang over the wall, as they do
    if (yardSpot(x, z, 1.4, null, 6.2, 3.6) && plant(x, z, rnd(b.id, 19 + k) < 0.72 ? 0 : 1, 4)) yardTrees++;
  }
}
// The blocks of flats and the public buildings stand among trees too (the Soviet quarters were
// planted densely): a few round each, PLACED by rule like the rest.
let blockTrees = 0;
for (const b of buildings) {
  if (b.kind !== KIND.block && b.kind !== KIND.civic) continue;
  const c = centroid(b.outer);
  const reach = Math.sqrt(b.area) * 0.62;
  const n = Math.min(7, 2 + Math.floor(b.area / 260));
  for (let k = 0; k < n; k++) {
    const ang = rnd(b.id, 31 + k) * Math.PI * 2;
    const d = reach + 4 + rnd(b.id, 41 + k) * 9;
    const x = c[0] + Math.cos(ang) * d;
    const z = c[1] + Math.sin(ang) * d;
    if (yardSpot(x, z, 2.6, null, 6.2, 2.4) && plant(x, z, 1 + Math.floor(rnd(b.id, 51 + k) * 2), 6)) blockTrees++;
  }
}

// --- crossings, signals, sights --------------------------------------------------------------
const crossings = []; // [x, z, heading of the road (decidegrees), road width (dm)]
for (const e of elements) {
  if (e.type !== 'node' || e.tags?.highway !== 'crossing') continue;
  const p = project(e);
  let best = null;
  for (const s of roadGrid.near(p[0], p[1], 2)) {
    if (s.r.kind > 3) continue;
    const d = distToSegment(p, s.a, s.b);
    if (d < 1.5 && (!best || d < best.d)) best = { d, s };
  }
  if (best && inBounds(p[0], p[1], 4)) crossings.push([p[0], p[1], Math.round((Math.atan2(best.s.b[1] - best.s.a[1], best.s.b[0] - best.s.a[0]) * 1800) / Math.PI), best.s.r.width]);
}
const sights = [];
const seen = new Set();
const addSight = (name, x, z, rank) => {
  if (!name || seen.has(name) || !inBounds(x, z, 10)) return;
  seen.add(name);
  sights.push({ name, x, z, rank });
};
for (const b of buildings) if (b.name && b.kind === KIND.historic && (b.hasParts || b.area > 350)) addSight(b.name, ...centroid(b.outer), b.hasParts ? 0 : 1);
addSight('Registon maydoni', 0, -18, 0);

// --- where the ride starts: on Registon ko'chasi, by the square, facing along the street ------
function findSpawn() {
  const id = nameIndex.get("Registon ko'chasi");
  let best = null;
  for (const r of roads) {
    if (r.name !== id || r.kind > 2) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const len = dist(a, b);
      for (let s = 0; s <= len; s += 4) {
        const p = [a[0] + ((b[0] - a[0]) * s) / len, a[1] + ((b[1] - a[1]) * s) / len];
        const d = dist(p, [0, 30]);
        if (!best || d < best.d) best = { d, p, a, b, r };
      }
    }
  }
  if (!best) return { x: 0, z: 60, heading: 0 };
  let hx = best.b[0] - best.a[0];
  let hz = best.b[1] - best.a[1];
  if (hx > 0) [hx, hz] = [-hx, -hz]; // drive west first: the square opens on the right
  const len = Math.hypot(hx, hz);
  // right-hand traffic: sit in the lane to the right of the centre line
  const right = [-hz / len, hx / len];
  const lane = Math.min(best.r.width / 4, 3.2);
  return {
    x: best.p[0] + right[0] * lane - (hx / len) * 55,
    z: best.p[1] + right[1] * lane - (hz / len) * 55,
    heading: Math.atan2(hx, hz), // the car faces +Z at heading 0
    street: best.r.name,
  };
}
const spawn = findSpawn();

// --- write ----------------------------------------------------------------------------------
const dm = (v) => Math.round(v * 10);
function packRing(r) {
  const out = [r.length, dm(r[0][0]), dm(r[0][1])];
  let px = out[1];
  let pz = out[2];
  for (let i = 1; i < r.length; i++) {
    const x = dm(r[i][0]);
    const z = dm(r[i][1]);
    out.push(x - px, z - pz);
    px = x;
    pz = z;
  }
  return out;
}
const ccw = (r) => (ringArea(r) < 0 ? r : r.slice().reverse()); // one winding for every ring
const packPoly = (p, tol) => {
  const outer = ccw(p.portal ? p.outer : simplifyRing(p.outer, tol));
  const holes = p.holes.map((h) => ccw(simplifyRing(h, tol)));
  return [holes.length, ...packRing(outer), ...holes.flatMap(packRing)];
};
// a portal's face index was taken on the ring as stored: keep it valid if ccw() reversed it
for (const p of keptParts) {
  if (!p.portal) continue;
  if (ringArea(p.outer) >= 0) {
    const n = p.outer.length;
    const i = p.portal - 1;
    p.outer = p.outer.slice().reverse();
    p.portal = ((n - 2 - i + n) % n) + 1;
  }
}
const out = {
  v: 1,
  origin: [ORIGIN.lat, ORIGIN.lon],
  bounds: [dm(BOUNDS.minX), dm(BOUNDS.minZ), dm(BOUNDS.maxX), dm(BOUNDS.maxZ)],
  attribution: `© OpenStreetMap contributors, ODbL. Map data of ${osmDate}.`,
  names,
  spawn: { x: dm(spawn.x), z: dm(spawn.z), heading: +spawn.heading.toFixed(4), street: spawn.street ?? -1 },
  // [kind, height dm, seed, hasParts, holes, ring...]
  buildings: buildings
    .filter((b) => inBounds(...centroid(b.outer), -150))
    .map((b) => [b.kind, dm(b.h), b.id % 65536, (b.hasParts ? 1 : 0) | (b.neo ? 2 : 0) | (b.hip ? 4 : 0), ...packPoly(b, 0.25)]),
  // [kind, shape, height dm, min height dm, portal face + 1, holes, ring...]
  parts: keptParts.map((p) => [p.kind, p.shape || 0, dm(p.h), dm(p.minH), p.portal || 0, ...packPoly(p, 0.12)]),
  // [x, z, radius, base height, top height, ribbed] in dm
  domes: domes.map((d) => [dm(d.x), dm(d.z), dm(d.r), dm(d.base), dm(d.top), d.ribbed]),
  // [kind, width dm, name, oneway, n, x0, z0, deltas...]
  roads: roads.map((r) => [r.kind, dm(r.width), r.name, r.oneway ? 1 : 0, ...packRing(r.pts)]),
  areas: areas.map((a) => [a.kind, ...packRing(ccw(a.ring))]),
  walls: walls.filter((w) => w.pts.length > 1).map((w) => [w.kind, dm(w.h), ...packRing(w.pts)]),
  streams: streams.filter((s) => s.pts.length > 1).map((s) => [dm(s.width), ...packRing(s.pts)]),
  trees: trees.flatMap((t) => [dm(t[0]), dm(t[1]), t[2]]),
  lamps: lamps.flatMap((l) => [dm(l[0]), dm(l[1]), l[2]]),
  crossings: crossings.flatMap((c) => [dm(c[0]), dm(c[1]), c[2], dm(c[3])]),
  sights: sights.map((s) => [s.name, dm(s.x), dm(s.z), s.rank]),
  // the statue's square: [x, z, inner r, outer r (dm), from, to (decidegrees)]
  channels: channels.map((c) => [dm(c[0]), dm(c[1]), dm(c[2]), dm(c[3]), Math.round((c[4] * 1800) / Math.PI), Math.round((c[5] * 1800) / Math.PI)]),
  // [x, z (dm), from, to (decidegrees), r at the start, r at the end, width (dm)]
  beds: beds.map((b) => [dm(b[0]), dm(b[1]), Math.round((b[2] * 1800) / Math.PI), Math.round((b[3] * 1800) / Math.PI), dm(b[4]), dm(b[5]), dm(b[6])]),
  // [x, z, width, depth, height (dm), angle (decidegrees), stone: 0 red granite, 1 brown sign, 2 white]
  podiums: podiums.map((p) => [dm(p[0]), dm(p[1]), dm(p[2]), dm(p[3]), dm(p[4]), Math.round((p[5] * 1800) / Math.PI), p[6] ?? 0]),
};
mkdirSync(dirname(OUT), { recursive: true });
const text = JSON.stringify(out);
writeFileSync(OUT, text);

const roadKm = (k) => (roads.filter((r) => k(r)).reduce((s, r) => s + r.pts.slice(1).reduce((t, p, i) => t + dist(p, r.pts[i]), 0), 0) / 1000).toFixed(1);
console.log(`world          ${((BOUNDS.maxX - BOUNDS.minX) / 1000).toFixed(2)} x ${((BOUNDS.maxZ - BOUNDS.minZ) / 1000).toFixed(2)} km`);
console.log(`buildings      ${out.buildings.length} (${buildings.filter((b) => b.hasParts).length} drawn in parts)`);
console.log(`  by kind      ${Object.entries(KIND).map(([k, v]) => `${k} ${buildings.filter((b) => b.kind === v).length}`).join(', ')}`);
console.log(`parts          ${out.parts.length} kept of ${parts.length}; domes ${domes.length} (${domes.filter((d) => d.ribbed).length} ribbed); minarets ${keptParts.filter((p) => p.shape === SHAPE.minaret).length}; portals ${keptParts.filter((p) => p.portal).length}`);
console.log(`roads          ${roads.length}: main ${roadKm((r) => r.kind <= 2)} km, streets ${roadKm((r) => r.kind === 3 || r.kind === 4)} km, on foot ${roadKm((r) => r.kind >= 5)} km; ${names.length} names`);
console.log(`areas          ${areas.length}; walls ${out.walls.length}; streams ${out.streams.length}; statue square: ${channels.length} channel pieces, ${beds.length} beds`);
console.log(`trees          ${trees.length} (${mappedTrees} mapped, the rest placed by rule, ${yardTrees} of them in the yards, ${blockTrees} round the blocks); lamps ${lamps.length}; crossings ${crossings.length}`);
console.log(`yard walls     ${yardWalls} runs, ${yardWallKm.toFixed(1)} km (placed by rule)`);
console.log(`sights         ${sights.length}: ${sights.filter((s) => s.rank === 0).map((s) => s.name).join(' | ')}`);
console.log(`spawn          ${spawn.x.toFixed(1)}, ${spawn.z.toFixed(1)} heading ${((spawn.heading * 180) / Math.PI).toFixed(0)} deg on ${names[spawn.street] ?? '?'}`);
console.log(`written        ${OUT.replace(root, '.')}  ${(text.length / 1024).toFixed(0)} kB`);
