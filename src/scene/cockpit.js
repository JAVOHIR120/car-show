// The inside of the car while it is driven: the steering wheel turns with the front wheels, the
// needles of the model's own cluster follow the engine and the speed, and a car with a digital
// cluster has it redrawn. What moves and where it sits is measured per model (src/cars.js,
// `cockpit`); a car without the data is simply left as it is.
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Vector3 } from 'three';

const DEG = Math.PI / 180;
const turn = new Quaternion();
const axis = new Vector3();

export class Cockpit {
  /**
   * @param {import('./carRig.js').CarRig} car
   * @param {object} config the car's entry in src/cars.js
   */
  constructor(car, config) {
    this.car = car;
    this.cfg = config.cockpit ?? null;
    this.eye = this.cfg ? new Vector3(...this.cfg.eye) : null;
    const byName = new Map();
    car.root.traverse((o) => {
      if (o.name && !byName.has(o.name)) byName.set(o.name, o);
    });
    const c = this.cfg ?? {};
    this.steer = (c.steer?.nodes ?? []).map((n) => byName.get(n)).filter(Boolean).map((o) => ({ o, rest: o.quaternion.clone() }));
    this.steerAxis = new Vector3(...(c.steer?.axis ?? [0, 1, 0]));
    this.ratio = c.steer?.ratio ?? 12;
    this.needles = (c.needles ?? [])
      .map((n) => ({ ...n, o: byName.get(n.node) }))
      .filter((n) => n.o)
      .map((n) => ({ ...n, rest: n.o.quaternion.clone(), shown: null }));
    this.panel = null;
    if (c.display) this._display(c.display);
    else if (c.screen) this._screen(c.screen);
    this._clock = 0;
    this.shown = { rpm: 0, kmh: 0 };
  }

  /** The car's own display mesh (by material) gets a canvas: its picture, redrawn with the live values. */
  _display(d) {
    let mat = null;
    this.car.root.traverse((o) => {
      if (!mat && o.isMesh && o.material?.name === d.material) mat = o.material;
    });
    if (!mat?.map?.image) return;
    const base = mat.map.image;
    const canvas = document.createElement('canvas');
    canvas.width = base.width;
    canvas.height = base.height;
    const tex = new CanvasTexture(canvas);
    tex.flipY = mat.map.flipY;
    tex.colorSpace = SRGBColorSpace;
    tex.wrapS = mat.map.wrapS;
    tex.wrapT = mat.map.wrapT;
    tex.anisotropy = 8;
    // (its glow stays with the car's lights: the screen comes on with the ignition)
    this.panel = { kind: d.kind, canvas, ctx: canvas.getContext('2d'), base, tex, mat, saved: { map: mat.map, emissiveMap: mat.emissiveMap } };
  }

  /** A display of our own on the dash (a car modelled without one). */
  _screen(s) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = Math.round((512 * s.size[1]) / s.size[0]);
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    const mesh = new Mesh(new PlaneGeometry(s.size[0], s.size[1]), new MeshBasicMaterial({ map: tex, toneMapped: false }));
    mesh.position.set(...s.centre);
    this.car.root.add(mesh);
    this.car.root.updateMatrixWorld(true);
    mesh.lookAt(this.car.root.localToWorld(this.eye.clone()));
    mesh.visible = false;
    this.panel = { kind: 'screen', canvas, ctx: canvas.getContext('2d'), tex, mesh };
  }

  /** Show the live parts (entering the ride). */
  start() {
    const p = this.panel;
    if (!p) return;
    if (p.mesh) p.mesh.visible = true;
    if (p.mat) {
      p.mat.map = p.tex;
      p.mat.emissiveMap = p.tex;
      p.mat.needsUpdate = true;
    }
  }

  /** Put everything back as the model was (leaving the ride, or another car). */
  stop() {
    for (const s of this.steer) {
      s.o.quaternion.copy(s.rest);
      s.o.updateMatrix();
    }
    for (const n of this.needles) {
      n.o.quaternion.copy(n.rest);
      n.o.updateMatrix();
      n.shown = null;
    }
    const p = this.panel;
    if (p?.mesh) p.mesh.visible = false;
    if (p?.mat) {
      Object.assign(p.mat, p.saved);
      p.mat.needsUpdate = true;
    }
  }

  dispose() {
    this.stop();
    const p = this.panel;
    if (!p) return;
    p.tex.dispose();
    if (p.mesh) {
      p.mesh.removeFromParent();
      p.mesh.geometry.dispose();
      p.mesh.material.dispose();
    }
  }

  /**
   * @param {number} dt seconds
   * @param {{rpm:number, kmh:number, steer:number, gear:(number|string), running:boolean}} s
   *        steer: the front wheels' angle, radians (+ to the left)
   */
  update(dt, s) {
    for (const w of this.steer) {
      turn.setFromAxisAngle(axis.copy(this.steerAxis), s.steer * this.ratio);
      w.o.quaternion.copy(w.rest).multiply(turn);
      w.o.updateMatrix();
    }
    // needles have a little inertia, as the real ones (stepper motors) do
    const k = 1 - Math.exp(-dt * 14);
    for (const n of this.needles) {
      const value = n.value === 'rpm' ? (s.running ? s.rpm : 0) : n.value === 'speed' ? s.kmh : 0;
      const target = n.value === 'fixed' ? n.angle : (value - n.at) * n.perUnit;
      n.shown = n.shown === null ? target : n.shown + (target - n.shown) * k;
      turn.setFromAxisAngle(axis.set(0, 0, 1), n.shown * DEG);
      n.o.quaternion.copy(n.rest).multiply(turn);
      n.o.updateMatrix();
    }
    this.shown.rpm += ((s.running ? s.rpm : 0) - this.shown.rpm) * k;
    this.shown.kmh += (s.kmh - this.shown.kmh) * k;
    // the screens are redrawn twenty times a second
    this._clock -= dt;
    if (!this.panel || this._clock > 0) return;
    this._clock = 0.05;
    if (this.panel.kind === 'lambo') this._drawLambo(s);
    else if (this.panel.kind === 'screen') this._drawScreen(s);
    this.panel.tex.needsUpdate = true;
  }

  /**
   * Aventador: the model shows only the top band of its cluster picture (picture y 20 to 185),
   * upside down. Its rev arc falls outside that band, so the revs are a lit bar along the top of
   * what shows; the speed is written where the picture has "0", the gear by the car picture.
   * Text is drawn upside down to read the right way up.
   */
  _drawLambo(s) {
    const { ctx: x, base } = this.panel;
    x.drawImage(base, 0, 0);
    const flipText = (text, cx, cy, font, colour, align = 'center') => {
      x.save();
      x.translate(cx, cy);
      x.scale(1, -1);
      x.font = font;
      x.fillStyle = colour;
      x.textAlign = align;
      x.textBaseline = 'middle';
      x.fillText(text, 0, 0);
      x.restore();
    };
    // the rev bar: 0 to 10 thousand, yellow to red, a glow like the real one
    x.fillStyle = '#050505';
    x.fillRect(236, 118, 552, 52);
    const f = Math.min(1, this.shown.rpm / 10000);
    const n = 50;
    for (let i = 0; i < n; i++) {
      const on = i / n < f;
      const t = i / n;
      x.fillStyle = on ? (t > 0.85 ? '#ff2a12' : t > 0.65 ? '#ff7a1a' : '#ffc21a') : '#1c1c1c';
      x.fillRect(244 + i * 10.7, 138, 8, 22);
    }
    for (let k = 0; k <= 10; k += 2) flipText(String(k), 248 + k * 53.5, 127, '600 15px Barlow, Arial, sans-serif', '#d8d8d8');
    // speed, where the picture shows "0"
    x.fillStyle = '#000';
    x.fillRect(688, 62, 100, 54);
    flipText(String(Math.round(this.shown.kmh)), 784, 89, 'bold 46px Barlow, Arial, sans-serif', '#f4f4f4', 'right');
    // gear, by the car picture
    x.fillStyle = '#000';
    x.fillRect(612, 58, 62, 62);
    flipText(s.gear === 0 ? 'N' : String(s.gear), 643, 89, 'bold 52px Barlow, Arial, sans-serif', s.gear === 'R' ? '#ff3b30' : '#ffffff');
  }

  /** Concept GT: a band of rev lights, the gear and the speed. */
  _drawScreen(s) {
    const { ctx: x, canvas: c } = this.panel;
    const w = c.width;
    const h = c.height;
    x.fillStyle = '#05070a';
    x.fillRect(0, 0, w, h);
    const f = Math.min(1, this.shown.rpm / 8000);
    const n = 24;
    for (let i = 0; i < n; i++) {
      const on = i / n < f;
      x.fillStyle = on ? (i > n * 0.83 ? '#ff2d2d' : i > n * 0.6 ? '#ffb020' : '#2ee66b') : '#1a1f24';
      x.fillRect(12 + i * ((w - 24) / n), 8, (w - 24) / n - 4, h * 0.16);
    }
    x.fillStyle = s.gear === 'R' ? '#ff4d4d' : '#ffffff';
    x.font = `bold ${Math.round(h * 0.62)}px Barlow, Arial, sans-serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(s.gear === 0 ? 'N' : String(s.gear), w / 2, h * 0.62);
    x.font = `600 ${Math.round(h * 0.34)}px Barlow, Arial, sans-serif`;
    x.textAlign = 'right';
    x.fillText(String(Math.round(this.shown.kmh)), w - 16, h * 0.62);
    x.font = `500 ${Math.round(h * 0.16)}px Barlow, Arial, sans-serif`;
    x.fillStyle = '#8f99a3';
    x.fillText('km/soat', w - 16, h * 0.88);
    x.textAlign = 'left';
    x.font = `600 ${Math.round(h * 0.3)}px Barlow, Arial, sans-serif`;
    x.fillStyle = '#ffffff';
    x.fillText(String(Math.round(this.shown.rpm / 100) * 100), 16, h * 0.62);
  }
}
