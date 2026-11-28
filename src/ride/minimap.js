// The map in the corner: the real street plan, turning with the car (ahead is up).
// The whole city is drawn once on a hidden canvas; every frame shows the piece around the car.
import { AREA, ROAD } from './cityData.js';

const SCALE = 0.5; // pixels per metre on the hidden canvas
const ROADS = [
  // kind: [colour, width in px]
  [ROAD.service, '#4d5259', 1],
  [ROAD.residential, '#7c828b', 1.6],
  [ROAD.tertiary, '#c9cdd3', 2.4],
  [ROAD.secondary, '#f1f2f4', 3],
  [ROAD.primary, '#f4c552', 3.6],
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
    this.bounds = data.bounds;
    this.sights = data.sights;
    const b = data.bounds;
    const map = document.createElement('canvas');
    map.width = Math.ceil((b.maxX - b.minX) * SCALE);
    map.height = Math.ceil((b.maxZ - b.minZ) * SCALE);
    const c = map.getContext('2d');
    const X = (x) => (x - b.minX) * SCALE;
    const Z = (z) => (z - b.minZ) * SCALE;
    const path = (ring, close) => {
      c.beginPath();
      for (let i = 0; i < ring.length; i += 2) c[i ? 'lineTo' : 'moveTo'](X(ring[i]), Z(ring[i + 1]));
      if (close) c.closePath();
    };
    c.fillStyle = '#17191d';
    c.fillRect(0, 0, map.width, map.height);
    for (const a of data.areas) {
      c.fillStyle = a.kind === AREA.water ? '#1f4252' : a.kind === AREA.plaza || a.kind === AREA.parking ? '#33312d' : '#22361f';
      path(a.ring, true);
      c.fill();
    }
    c.fillStyle = '#2b2e34';
    for (const bd of data.buildings) {
      path(bd.outer, true);
      c.fill();
    }
    c.fillStyle = '#6a5a34';
    for (const r of regions) {
      path(r.ring, true);
      c.fill();
    }
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (const [kind, colour, width] of ROADS) {
      c.strokeStyle = colour;
      c.lineWidth = width;
      for (const r of data.roads) {
        if (r.kind !== kind) continue;
        path(r.pts, false);
        c.stroke();
      }
    }
    this.map = map;
    this._size = 0;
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

  /**
   * @param {number} x car position, metres
   * @param {number} z
   * @param {number} heading 0 looks along +Z (south), growing to the car's left
   */
  draw(x, z, heading) {
    const size = this._fit();
    if (!size) return;
    const c = this.ctx;
    const zoom = size / 150; // the circle shows about 300 metres across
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
    c.scale(zoom, zoom);
    const mx = (x - this.bounds.minX) * SCALE;
    const mz = (z - this.bounds.minZ) * SCALE;
    c.imageSmoothingQuality = 'high';
    c.drawImage(this.map, -mx, -mz);
    // sights near by
    c.fillStyle = '#35d0e0';
    for (const s of this.sights) {
      const sx = (s.x - this.bounds.minX) * SCALE - mx;
      const sz = (s.z - this.bounds.minZ) * SCALE - mz;
      if (Math.abs(sx) > 120 || Math.abs(sz) > 120) continue;
      c.beginPath();
      c.arc(sx, sz, s.rank === 0 ? 3.2 : 2.2, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
    // the car: an arrow pointing up
    const u = size / 160;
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
