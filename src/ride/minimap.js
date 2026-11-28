// The map in the corner: the real street plan, turning with the car (ahead is up).
// Drawn afresh every time from the streets around the car: the whole city is far too large to
// keep as one picture.
import { AREA, ROAD } from './cityData.js';

const CELL = 250; // metres: the streets are sorted into squares of this size once
const VIEW = 300; // metres across the circle
const STYLE = [
  // by road kind: colour, and the least width in pixels (a real width is used when it is wider)
  { colour: '#f4c552', min: 2.6 }, // primary
  { colour: '#f1f2f4', min: 2.2 }, // secondary
  { colour: '#c9cdd3', min: 1.8 }, // tertiary
  { colour: '#7c828b', min: 1.2 }, // residential
  { colour: '#4d5259', min: 0.8 }, // service
];

export class Minimap {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} data the city (cityData.js)
   * @param {{ring: Float32Array}[]} regions the blocks of the real scans (shown as landmarks)
   */
  constructor(canvas, data, regions = []) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.sights = data.sights;
    this.regions = regions;
    this.roads = data.roads.filter((r) => r.kind <= ROAD.service);
    this.areas = data.areas.filter((a) => a.ring.length >= 6);
    const b = data.bounds;
    this.minX = b.minX;
    this.minZ = b.minZ;
    this.cols = Math.ceil((b.maxX - b.minX) / CELL) + 1;
    this.roadCells = new Map();
    this.areaCells = new Map();
    const put = (map, x0, z0, x1, z1, id) => {
      for (let ix = Math.floor((x0 - b.minX) / CELL); ix <= Math.floor((x1 - b.minX) / CELL); ix++) {
        for (let iz = Math.floor((z0 - b.minZ) / CELL); iz <= Math.floor((z1 - b.minZ) / CELL); iz++) {
          const k = ix + iz * this.cols;
          let list = map.get(k);
          if (!list) map.set(k, (list = []));
          list.push(id);
        }
      }
    };
    const box = (pts) => {
      let x0 = Infinity;
      let x1 = -Infinity;
      let z0 = Infinity;
      let z1 = -Infinity;
      for (let i = 0; i < pts.length; i += 2) {
        x0 = Math.min(x0, pts[i]);
        x1 = Math.max(x1, pts[i]);
        z0 = Math.min(z0, pts[i + 1]);
        z1 = Math.max(z1, pts[i + 1]);
      }
      return [x0, z0, x1, z1];
    };
    this.roads.forEach((r, i) => put(this.roadCells, ...box(r.pts), i));
    this.areas.forEach((a, i) => put(this.areaCells, ...box(a.ring), i));
    this._size = 0;
    this._seen = new Set();
  }

  /** Match the canvas to its box on the page (sharp on dense screens). */
  _fit() {
    const css = this.canvas.clientWidth || 160;
    const px = Math.round(css * Math.min(window.devicePixelRatio || 1, 2));
    if (px !== this._size) {
      this._size = px;
      this.canvas.width = px;
      this.canvas.height = px;
    }
    return px;
  }

  _near(map, x, z, reach) {
    const seen = this._seen;
    seen.clear();
    for (let ix = Math.floor((x - reach - this.minX) / CELL); ix <= Math.floor((x + reach - this.minX) / CELL); ix++) {
      for (let iz = Math.floor((z - reach - this.minZ) / CELL); iz <= Math.floor((z + reach - this.minZ) / CELL); iz++) {
        const list = map.get(ix + iz * this.cols);
        if (list) for (const id of list) seen.add(id);
      }
    }
    return seen;
  }

  /**
   * @param {number} x car position, metres
   * @param {number} z
   * @param {number} heading 0 looks along +Z (south), growing to the car's left
   * @param {{pts: number[], to: {x:number, z:number}}} [route] the satnav's route, drawn on top
   * @param {number} [from] the index of the route point the car has reached
   */
  draw(x, z, heading, route = null, from = 0) {
    const size = this._fit();
    if (!size) return;
    const c = this.ctx;
    const k = size / VIEW; // pixels per metre
    const u = size / 160;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, size, size);
    c.save();
    c.beginPath();
    c.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = '#17191d';
    c.fillRect(0, 0, size, size);
    // the car sits a little below the middle, so more of the road ahead shows
    c.translate(size / 2, size * 0.62);
    c.rotate(heading + Math.PI);
    c.scale(k, k);
    c.translate(-x, -z);
    const reach = VIEW * 0.75;
    const path = (pts, close) => {
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) c[i ? 'lineTo' : 'moveTo'](pts[i], pts[i + 1]);
      if (close) c.closePath();
    };
    for (const i of this._near(this.areaCells, x, z, reach)) {
      const a = this.areas[i];
      c.fillStyle = a.kind === AREA.water || a.kind === AREA.fountain ? '#1f4252' : a.kind === AREA.plaza || a.kind === AREA.parking ? '#33312d' : '#22361f';
      path(a.ring, true);
      c.fill();
    }
    c.fillStyle = '#6a5a34';
    for (const r of this.regions) {
      if (r.bounds.maxX < x - reach || r.bounds.minX > x + reach || r.bounds.maxZ < z - reach || r.bounds.minZ > z + reach) continue;
      path(r.ring, true);
      c.fill();
    }
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const near = [...this._near(this.roadCells, x, z, reach)];
    for (let kind = STYLE.length - 1; kind >= 0; kind--) {
      const style = STYLE[kind];
      c.strokeStyle = style.colour;
      for (const i of near) {
        const r = this.roads[i];
        if (r.kind !== kind) continue;
        c.lineWidth = Math.max(r.width * 0.8, style.min / k);
        path(r.pts, false);
        c.stroke();
      }
    }
    // the route, from the car on: a bright band with a dark edge, as the game draws it
    if (route) {
      const p = route.pts;
      c.beginPath();
      c.moveTo(x, z);
      for (let i = Math.max(0, from + 1) * 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
      c.strokeStyle = 'rgba(4, 10, 26, 0.85)';
      c.lineWidth = 9 / k * u;
      c.stroke();
      c.strokeStyle = '#2f7bff';
      c.lineWidth = 5.5 / k * u;
      c.stroke();
      c.fillStyle = '#2f7bff';
      c.strokeStyle = '#ffffff';
      c.lineWidth = 1.6 / k * u;
      c.beginPath();
      c.arc(route.to.x, route.to.z, 6 / k * u, 0, Math.PI * 2);
      c.fill();
      c.stroke();
    }
    c.fillStyle = '#35d0e0';
    for (const s of this.sights) {
      if (Math.abs(s.x - x) > reach || Math.abs(s.z - z) > reach) continue;
      c.beginPath();
      c.arc(s.x, s.z, (s.rank === 0 ? 3.4 : 2.4) / k * u, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
    // the car: an arrow pointing up
    c.translate(size / 2, size * 0.62);
    c.beginPath();
    c.moveTo(0, -9 * u);
    c.lineTo(6.5 * u, 7 * u);
    c.lineTo(0, 3.5 * u);
    c.lineTo(-6.5 * u, 7 * u);
    c.closePath();
    c.fillStyle = '#ff4a1c';
    c.fill();
    c.lineWidth = 1.5 * u;
    c.strokeStyle = '#ffffff';
    c.stroke();
    // north
    c.setTransform(1, 0, 0, 1, 0, 0);
    const a = heading + Math.PI; // the map's turn: north (-Z) lands at this angle from "up"
    const nx = size / 2 + Math.sin(a) * (size / 2 - 11 * u);
    const ny = size / 2 - Math.cos(a) * (size / 2 - 11 * u);
    c.fillStyle = 'rgba(12,13,16,0.82)';
    c.beginPath();
    c.arc(nx, ny, 8 * u, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#f4f5f7';
    c.font = `700 ${Math.round(10 * u)}px Barlow, sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText('N', nx, ny + 0.5 * u);
  }
}
