// The big map (M), as the game's: the whole city north up, dragged with the mouse, zoomed with
// the wheel; a click on it, or a place from the list, sets the destination and the satnav works
// out the way. The drive waits while it is open.
import { AREA, ROAD } from './cityData.js';

const ROAD_STYLE = [
  { colour: '#f4c552', min: 2.4 },
  { colour: '#eef0f3', min: 1.9 },
  { colour: '#c4c9d0', min: 1.5 },
  { colour: '#7d838c', min: 1 },
  { colour: '#535860', min: 0.7 },
];

// Cyrillic letters that look like Latin ones, as some map names mix them ("Tillаkori" with a
// Cyrillic "а"): read as the Latin letters they show
const LOOKALIKE = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', А: 'A', В: 'B', Е: 'E', К: 'K', М: 'M', Н: 'H', О: 'O', Р: 'P', С: 'C', Т: 'T', Х: 'X' };
const latin = (name) => {
  const fixed = name.replace(/[аеорсухАВЕКМНОРСТХ]/g, (ch) => LOOKALIKE[ch]);
  return /^[\p{Script=Latin}\s'`’.-]+$/u.test(fixed) ? fixed : null;
};

function box(pts) {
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
}

export class MapView {
  /**
   * @param {HTMLElement} root where the overlay goes
   * @param {object} data the city (cityData.js)
   * @param {{onPick:(x:number,z:number,name?:string)=>void, onClear:()=>void, onClose:()=>void}} h
   */
  constructor(root, data, h) {
    this.h = h;
    this.data = data;
    this.roads = data.roads.filter((r) => r.kind <= ROAD.service).map((r) => ({ r, b: box(r.pts) }));
    this.areas = data.areas.filter((a) => a.ring.length >= 6 && a.kind !== AREA.granite && a.kind !== AREA.paved).map((a) => ({ a, b: box(a.ring) }));
    // the places worth driving to: the sights of the first rank, named in Latin letters
    this.places = data.sights
      .filter((s) => s.rank === 0 && latin(s.name))
      .map((s) => ({ ...s, name: latin(s.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const el = document.createElement('div');
    el.className = 'mapview';
    el.hidden = true;
    el.innerHTML = `
      <canvas class="mapview__canvas" aria-label="Samarqand xaritasi: manzilni belgilash uchun bosing"></canvas>
      <aside class="mapview__side">
        <h2 class="mapview__title">Xarita</h2>
        <p class="mapview__lead">Manzilni belgilang: xaritaga bosing yoki joyni tanlang. Navigator yo‘lni ko‘rsatib, ovoz bilan boshlab boradi.</p>
        <div class="mapview__places"></div>
        <div class="mapview__route" hidden><b></b><span></span></div>
        <button class="mapview__clear" type="button" hidden>Marshrutni bekor qilish</button>
        <button class="mapview__close" type="button">Haydashga qaytish · M</button>
      </aside>
      <div class="mapview__hint">Surish: sichqoncha · yaqinlashtirish: g‘ildirakcha · manzil: bosish</div>`;
    root.append(el);
    this.el = el;
    this.canvas = el.querySelector('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.routeBox = el.querySelector('.mapview__route');
    this.clearBtn = el.querySelector('.mapview__clear');
    const list = el.querySelector('.mapview__places');
    for (const p of this.places) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mapview__place';
      b.textContent = p.name;
      b.addEventListener('click', () => {
        this.cx = p.x;
        this.cz = p.z;
        h.onPick(p.x, p.z, p.name);
      });
      list.append(b);
    }
    this.clearBtn.addEventListener('click', () => h.onClear());
    el.querySelector('.mapview__close').addEventListener('click', () => h.onClose());
    this.cx = 0;
    this.cz = 0;
    this.scale = 0.35; // px per metre
    this.car = null;
    this.route = null;
    this.goal = null;
    let drag = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0 };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      this.cx -= dx / this.scale;
      this.cz -= dy / this.scale;
      this.draw();
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const click = drag.moved < 6;
      drag = null;
      if (!click) return;
      const r = this.canvas.getBoundingClientRect();
      const x = this.cx + (e.clientX - r.left - r.width / 2) / this.scale;
      const z = this.cz + (e.clientY - r.top - r.height / 2) / this.scale;
      h.onPick(x, z);
    });
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = this.canvas.getBoundingClientRect();
        const mx = e.clientX - r.left - r.width / 2;
        const my = e.clientY - r.top - r.height / 2;
        const wx = this.cx + mx / this.scale;
        const wz = this.cz + my / this.scale;
        this.scale = Math.min(3, Math.max(0.04, this.scale * Math.exp(-e.deltaY * 0.0015)));
        this.cx = wx - mx / this.scale;
        this.cz = wz - my / this.scale;
        this.draw();
      },
      { passive: false },
    );
    this._onResize = () => this.open && this.draw();
    window.addEventListener('resize', this._onResize);
  }

  get open() {
    return !this.el.hidden;
  }

  show(car) {
    this.car = car;
    this.cx = car.x;
    this.cz = car.z;
    this.el.hidden = false;
    this.draw();
  }

  hide() {
    this.el.hidden = true;
  }

  /** The route to show (or null), with its length and time for the side panel. */
  setRoute(route, goal, name) {
    this.route = route;
    this.goal = goal;
    this.clearBtn.hidden = !route;
    this.routeBox.hidden = !route;
    if (route) {
      const km = route.length / 1000;
      const min = Math.max(1, Math.round(route.length / 9 / 60));
      this.routeBox.querySelector('b').textContent = name || 'Belgilangan manzil';
      this.routeBox.querySelector('span').textContent = `${km.toFixed(1).replace('.', ',')} km · ~${min} daqiqa`;
    }
    if (this.open) this.draw();
  }

  draw() {
    const c = this.ctx;
    const css = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(css.width * dpr);
    const H = Math.round(css.height * dpr);
    if (!W || !H) return;
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    const k = this.scale * dpr;
    const x0 = this.cx - W / 2 / k;
    const x1 = this.cx + W / 2 / k;
    const z0 = this.cz - H / 2 / k;
    const z1 = this.cz + H / 2 / k;
    const seen = (b) => b[2] >= x0 && b[0] <= x1 && b[3] >= z0 && b[1] <= z1;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#121418';
    c.fillRect(0, 0, W, H);
    c.setTransform(k, 0, 0, k, W / 2 - this.cx * k, H / 2 - this.cz * k);
    const path = (pts, close) => {
      c.beginPath();
      for (let i = 0; i < pts.length; i += 2) c[i ? 'lineTo' : 'moveTo'](pts[i], pts[i + 1]);
      if (close) c.closePath();
    };
    for (const { a, b } of this.areas) {
      if (!seen(b)) continue;
      // at a city-wide zoom, only areas big enough to see
      if ((b[2] - b[0]) * k < 2 && (b[3] - b[1]) * k < 2) continue;
      c.fillStyle = a.kind === AREA.water || a.kind === AREA.fountain ? '#1d3f50' : a.kind === AREA.plaza || a.kind === AREA.parking ? '#2a2926' : '#1d3219';
      path(a.ring, true);
      c.fill();
    }
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (let kind = ROAD_STYLE.length - 1; kind >= 0; kind--) {
      // small streets only once the map is close enough to tell them apart
      if (kind >= 3 && k < 0.18) continue;
      if (kind === 4 && k < 0.5) continue;
      const s = ROAD_STYLE[kind];
      c.strokeStyle = s.colour;
      for (const { r, b } of this.roads) {
        if (r.kind !== kind || !seen(b)) continue;
        c.lineWidth = Math.max(r.width * 0.85, s.min / k);
        path(r.pts, false);
        c.stroke();
      }
    }
    // the route: a bright band with a dark edge
    if (this.route) {
      c.strokeStyle = 'rgba(4, 10, 26, 0.85)';
      c.lineWidth = Math.max(9, 11 / k);
      path(this.route.pts, false);
      c.stroke();
      c.strokeStyle = '#2f7bff';
      c.lineWidth = Math.max(5, 6 / k);
      c.stroke();
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    const toScreen = (x, z) => [(x - this.cx) * k + W / 2, (z - this.cz) * k + H / 2];
    // the sights, named; a name that would cover one already written is left out
    c.textBaseline = 'middle';
    c.font = `600 ${Math.round(12 * dpr)}px Barlow, sans-serif`;
    const taken = [];
    const sights = [...this.data.sights].sort((a, b) => a.rank - b.rank);
    for (const s of sights) {
      const [sx, sy] = toScreen(s.x, s.z);
      if (sx < -50 || sy < -20 || sx > W + 50 || sy > H + 20) continue;
      if (s.rank !== 0 && k < 0.5) continue;
      c.fillStyle = '#35d0e0';
      c.beginPath();
      c.arc(sx, sy, (s.rank === 0 ? 4.5 : 3) * dpr, 0, Math.PI * 2);
      c.fill();
      if (s.rank !== 0 && k < 0.9) continue;
      const name = latin(s.name) ?? s.name;
      const w = c.measureText(name).width;
      const r = [sx + 7 * dpr, sy - 8 * dpr, sx + 9 * dpr + w, sy + 8 * dpr];
      if (taken.some((t) => r[0] < t[2] && r[2] > t[0] && r[1] < t[3] && r[3] > t[1])) continue;
      taken.push(r);
      c.fillStyle = 'rgba(0,0,0,0.7)';
      c.fillText(name, sx + 8 * dpr + 1, sy + 1);
      c.fillStyle = '#e9f6f8';
      c.fillText(name, sx + 8 * dpr, sy);
    }
    // the destination: a flag
    if (this.goal) {
      const [gx, gy] = toScreen(this.goal.x, this.goal.z);
      c.fillStyle = '#2f7bff';
      c.strokeStyle = '#ffffff';
      c.lineWidth = 2 * dpr;
      c.beginPath();
      c.arc(gx, gy, 9 * dpr, 0, Math.PI * 2);
      c.fill();
      c.stroke();
      c.fillStyle = '#ffffff';
      c.beginPath();
      c.arc(gx, gy, 3 * dpr, 0, Math.PI * 2);
      c.fill();
    }
    // the car
    if (this.car) {
      const [px, py] = toScreen(this.car.x, this.car.z);
      c.translate(px, py);
      // heading 0 looks along +Z (down on this map); the arrow is drawn pointing up
      c.rotate(Math.PI - this.car.heading);
      c.scale(dpr, dpr);
      c.beginPath();
      c.moveTo(0, -12);
      c.lineTo(8.5, 9);
      c.lineTo(0, 4.5);
      c.lineTo(-8.5, 9);
      c.closePath();
      c.fillStyle = '#ff4a1c';
      c.fill();
      c.lineWidth = 2;
      c.strokeStyle = '#ffffff';
      c.stroke();
      c.setTransform(1, 0, 0, 1, 0, 0);
    }
    // scale bar
    const metres = [50, 100, 200, 500, 1000, 2000, 5000].find((m) => m * k > 90 * dpr) ?? 5000;
    const len = metres * k;
    c.strokeStyle = '#eef0f3';
    c.lineWidth = 2 * dpr;
    c.beginPath();
    c.moveTo(24 * dpr, H - 24 * dpr);
    c.lineTo(24 * dpr + len, H - 24 * dpr);
    c.stroke();
    c.fillStyle = '#eef0f3';
    c.font = `600 ${Math.round(12 * dpr)}px Barlow, sans-serif`;
    c.textBaseline = 'bottom';
    c.fillText(metres >= 1000 ? `${metres / 1000} km` : `${metres} m`, 24 * dpr, H - 30 * dpr);
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    this.el.remove();
  }
}
