// Show-floor interface: car info, paint, camera views and the cockpit cluster
// (tachometer, gear, speed, start button, horn, shifter, pedals). Plain DOM, no framework.
// On the street the display and the keys are those of the Forza Horizon games (rideHud.js).
import { RideHud } from './rideHud.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const TACH = { cx: 120, cy: 120, r: 96, from: 135, sweep: 270 };

const VIEW_LABELS = {
  hero: 'Umumiy',
  side: 'Yon',
  front: 'Old',
  rear: 'Orqa',
  top: 'Tepa',
  wheel: 'G‘ildirak',
  exhaust: 'Orqa detal',
};

const ICONS = {
  sound:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9.5v5h3.6L12 18.6V5.4L7.6 9.5H4z" fill="currentColor"/><path class="wave" d="M15.2 8.6a4.8 4.8 0 0 1 0 6.8M17.8 6a8.4 8.4 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path class="cross" d="M15.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5L8 12l6.5 6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 5.5L16 12l-6.5 6.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="7.2" r="1.35" fill="currentColor"/><path d="M12 11v6.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  horn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 10v4h2.8l6.2 4V6l-6.2 4H3.5z" fill="currentColor"/><path d="M15.5 9.2c1 .7 1.6 1.7 1.6 2.8s-.6 2.1-1.6 2.8M18.3 6.6c1.8 1.3 2.9 3.2 2.9 5.4s-1.1 4.1-2.9 5.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  wheel:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="2.1" fill="currentColor"/><path d="M12 14.1V20.4M10 11.4L3.8 9.6M14 11.4l6.2-1.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  camera:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.2h3.2l1.5-2.2h6.6l1.5 2.2H20a1 1 0 0 1 1 1v8.6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.2a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="13.2" r="3.4" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
  reset:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.2 12a6.8 6.8 0 1 0 2-4.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M4.6 4.6v3.8h3.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-8 7 8 7z" fill="currentColor"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l8 7-8 7z" fill="currentColor"/></svg>',
  gear:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M19.4 13.5l1.6 1.2-1.7 2.9-1.9-.7a7.6 7.6 0 0 1-1.6.9l-.3 2h-3.4l-.3-2a7.6 7.6 0 0 1-1.6-.9l-1.9.7-1.7-2.9 1.6-1.2a7.4 7.4 0 0 1 0-1.9L4.7 10.4l1.7-2.9 1.9.7a7.6 7.6 0 0 1 1.6-.9l.3-2h3.4l.3 2a7.6 7.6 0 0 1 1.6.9l1.9-.7 1.7 2.9-1.6 1.2a7.4 7.4 0 0 1 0 1.9z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  drift:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 19.5c4.2-.4 7-2.6 8.4-6.6S16 6.1 20.5 5.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M3.8 15.2c2.9-.4 4.8-1.9 5.8-4.6s2.8-4.5 6-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="2.2 2.6"/></svg>',
  power:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M7.2 6.6a7.2 7.2 0 1 0 9.6 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};

const polar = (deg, r) => {
  const a = (deg * Math.PI) / 180;
  return [TACH.cx + r * Math.cos(a), TACH.cy + r * Math.sin(a)];
};

function arcPath(fromDeg, toDeg, r) {
  const [x0, y0] = polar(fromDeg, r);
  const [x1, y1] = polar(toDeg, r);
  const large = toDeg - fromDeg > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function el(tag, attrs = {}, html = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (html) node.innerHTML = html;
  return node;
}

export class Hud {
  /**
   * @param {HTMLElement} root
   * @param {object} handlers onStartStop, onThrottle, onBrake, onShift, onHorn, onView, onPaint, onMute, onCar,
   *        and for the street ride: onRide, onSteer (-1 right .. 1 left), onCamera, onReset,
   *        onHandbrake (0 | 1), onDrift, onClutch (bool), onRewind, onLook ('left' | 'right' |
   *        'back' | 'front' | null), onMap, onTelemetry, onEscape
   */
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers;
    this._needleDeg = -1;
    this._gearText = '';
    this._speedText = '';
    this._rpmMax = 8000;
    this._keysDown = new Set();
    this.mode = 'show'; // 'show' on the turntable, 'ride' on the street
    this._steerKeys = { left: false, right: false };
    this._build();
    this.ride = new RideHud(this.root);
    this.ride.onStart = () => this.h.onStartStop();
    this.ride.onBox = () => this.h.onGearbox?.();
    this._bindKeys();
  }

  _build() {
    this.root.innerHTML = `
      <header class="top">
        <div class="brand"><span class="brand__mark">CAR SHOW</span><span class="brand__sub">3D ko‘rgazma</span></div>
        <div class="top__actions">
          <button class="ride-btn" id="btn-ride" type="button" aria-pressed="false" aria-label="Poyga trassasiga chiqish">${ICONS.wheel}<span id="ride-label">Poyga</span></button>
          <button class="icon-btn ride-tool drift-btn" id="btn-drift" type="button" aria-pressed="false" aria-label="Drift rejimi (F)" title="Drift rejimi (F)">${ICONS.drift}</button>
          <button class="icon-btn ride-tool" id="btn-cam" type="button" aria-label="Kamerani almashtirish (Tab)">${ICONS.camera}</button>
          <button class="icon-btn ride-tool" id="btn-gfx" type="button" aria-label="Grafika sozlamalari (Esc)" title="Grafika (Esc)">${ICONS.gear}</button>
          <button class="icon-btn ride-tool" id="btn-reset" type="button" aria-label="Yo‘lga qaytarish (R)">${ICONS.reset}</button>
          <button class="icon-btn" id="btn-info" type="button" aria-expanded="false" aria-controls="credits" aria-label="Manbalar va litsenziyalar">${ICONS.info}</button>
          <button class="icon-btn" id="btn-sound" type="button" aria-pressed="false" aria-label="Ovozni o‘chirish yoki yoqish (M)">${ICONS.sound}</button>
        </div>
      </header>

      <div class="where" id="where" aria-live="polite"><b id="where-street"></b><span id="where-sight"></span></div>
      <div class="map" id="map"><canvas id="minimap" role="img" aria-label="Xarita"></canvas><small>© OpenStreetMap</small></div>

      <aside class="credits" id="credits" aria-label="Manbalar va litsenziyalar" hidden>
        <h2 class="credits__title">Manbalar</h2>
        <dl class="credits__list" id="credits-list"></dl>
      </aside>

      <section class="info">
        <div class="info__head">
          <div class="info__make" id="info-make"></div>
          <div class="carnav" id="carnav">
            <button class="icon-btn" id="car-prev" type="button" aria-label="Oldingi mashina">${ICONS.prev}</button>
            <span class="carnav__count" id="car-count" aria-live="polite"></span>
            <button class="icon-btn" id="car-next" type="button" aria-label="Keyingi mashina">${ICONS.next}</button>
          </div>
        </div>
        <h1 class="info__name" id="info-name"></h1>
        <div class="info__layout" id="info-layout"></div>
        <p class="info__blurb" id="info-blurb"></p>
        <dl class="specs" id="info-specs"></dl>
        <div class="paints">
          <div class="paints__label">Rang · <span id="paint-name"></span></div>
          <div class="paints__row" id="paints" role="radiogroup" aria-label="Kuzov rangi"></div>
        </div>
      </section>

      <nav class="views" id="views" aria-label="Kamera ko‘rinishlari"></nav>

      <section class="cockpit" id="cockpit" aria-label="Boshqaruv">
        <div class="cockpit__side cockpit__side--left">
          <button class="start-btn" id="btn-start" type="button" aria-pressed="false">
            <span class="start-btn__ring"></span>
            <span class="start-btn__icon">${ICONS.power}</span>
            <span class="start-btn__label"><b>ENGINE</b><i id="start-label">START</i></span>
          </button>
          <button class="pad" id="btn-horn" type="button" aria-label="Signal (H)">${ICONS.horn}<span>Signal</span></button>
          <button class="pad pad--steer" id="btn-left" type="button" aria-label="Rul chapga">${ICONS.left}</button>
          <button class="pad pad--steer" id="btn-right" type="button" aria-label="Rul o‘ngga">${ICONS.right}</button>
        </div>

        <div class="cluster" id="cluster">
          <svg class="tach" id="tach" viewBox="0 0 240 240" role="img" aria-label="Taxometr"></svg>
          <div class="cluster__center">
            <div class="gear" id="gear">N</div>
            <div class="speed"><b id="speed">0</b><span>km/soat</span></div>
          </div>
          <div class="cluster__rpm"><b id="rpm">0</b><span>ayl/daq</span></div>
        </div>

        <div class="cockpit__side cockpit__side--right">
          <div class="shifter" role="group" aria-label="Uzatmalar">
            <button class="shift" id="btn-down" type="button" aria-label="Uzatmani tushirish">−</button>
            <span class="shifter__label">UZATMA</span>
            <button class="shift" id="btn-up" type="button" aria-label="Uzatmani ko‘tarish">+</button>
          </div>
          <div class="pedals">
            <button class="pedal pedal--hand" id="btn-hand" type="button" aria-label="Qo‘l tormozi (Space)">Qo‘l<br>tormozi</button>
            <button class="pedal pedal--brake" id="btn-brake" type="button">Tormoz</button>
            <button class="pedal pedal--gas" id="btn-gas" type="button">Gaz</button>
          </div>
        </div>

        <div class="keys keys--ride" id="keys-ride" aria-hidden="true">
          <span><kbd>W</kbd> gaz</span>
          <span><kbd>S</kbd> tormoz · orqaga</span>
          <span><kbd>A</kbd><kbd>D</kbd> rul</span>
          <span><kbd>Space</kbd> qo‘l tormozi</span>
          <span><kbd>E</kbd><kbd>Q</kbd> uzatma</span>
          <span><kbd>Shift</kbd> ilashish</span>
          <span><kbd>R</kbd> orqaga o‘rash</span>
          <span><kbd>Tab</kbd> kamera</span>
          <span><kbd>←</kbd><kbd>↓</kbd><kbd>→</kbd> qarash</span>
          <span><kbd>M</kbd> xarita</span>
          <span><kbd>F</kbd> drift</span>
          <span><kbd>T</kbd> telemetriya</span>
          <span><kbd>H</kbd> signal</span>
          <span><kbd>Enter</kbd> dvigatel</span>
          <span><kbd>Esc</kbd> grafika</span>
        </div>

        <div class="keys keys--show" aria-hidden="true">
          <span><kbd>E</kbd> dvigatel</span>
          <span><kbd>↑</kbd> gaz</span>
          <span><kbd>↓</kbd> / <kbd>Space</kbd> tormoz</span>
          <span><kbd>←</kbd><kbd>→</kbd> uzatma</span>
          <span><kbd>H</kbd> signal</span>
          <span><kbd>1</kbd>–<kbd>7</kbd> kamera</span>
        </div>
      </section>

      <div class="toast" id="toast" role="status" aria-live="polite"></div>
    `;

    const $ = (id) => this.root.querySelector(`#${id}`);
    this.dom = {
      make: $('info-make'),
      name: $('info-name'),
      layout: $('info-layout'),
      blurb: $('info-blurb'),
      specs: $('info-specs'),
      paints: $('paints'),
      paintName: $('paint-name'),
      carnav: $('carnav'),
      carCount: $('car-count'),
      views: $('views'),
      cockpit: $('cockpit'),
      cluster: $('cluster'),
      tach: $('tach'),
      gear: $('gear'),
      speed: $('speed'),
      rpm: $('rpm'),
      start: $('btn-start'),
      startLabel: $('start-label'),
      horn: $('btn-horn'),
      gas: $('btn-gas'),
      brake: $('btn-brake'),
      up: $('btn-up'),
      down: $('btn-down'),
      sound: $('btn-sound'),
      toast: $('toast'),
      info: this.root.querySelector('.info'),
      infoBtn: $('btn-info'),
      credits: $('credits'),
      creditsList: $('credits-list'),
      left: this.root.querySelector('.cockpit__side--left'),
      ride: $('btn-ride'),
      rideLabel: $('ride-label'),
      cam: $('btn-cam'),
      drift: $('btn-drift'),
      hand: $('btn-hand'),
      reset: $('btn-reset'),
      steerLeft: $('btn-left'),
      steerRight: $('btn-right'),
      whereStreet: $('where-street'),
      whereSight: $('where-sight'),
      minimap: $('minimap'),
    };

    const d = this.dom;
    d.start.addEventListener('click', () => this.h.onStartStop());
    d.up.addEventListener('click', () => this.h.onShift(1));
    d.down.addEventListener('click', () => this.h.onShift(-1));
    d.sound.addEventListener('click', () => this.h.onMute());
    d.infoBtn.addEventListener('click', () => this.setCreditsOpen(d.credits.hidden));
    // The sources panel closes on a click anywhere else and on Escape.
    this._onDocDown = (e) => {
      if (d.credits.hidden || d.credits.contains(e.target) || d.infoBtn.contains(e.target)) return;
      this.setCreditsOpen(false);
    };
    document.addEventListener('pointerdown', this._onDocDown);
    $('car-prev').addEventListener('click', () => this.h.onCar(-1));
    $('car-next').addEventListener('click', () => this.h.onCar(1));
    this._hold(d.gas, (on) => this.h.onThrottle(on ? 1 : 0));
    this._hold(d.brake, (on) => this.h.onBrake(on ? 1 : 0));
    this._hold(d.horn, (on) => this.h.onHorn(on));
    d.ride.addEventListener('click', () => this.h.onRide?.());
    d.cam.addEventListener('click', () => this.h.onCamera?.());
    d.drift.addEventListener('click', () => this.h.onDrift?.());
    this.root.querySelector('#btn-gfx').addEventListener('click', () => this.h.onSettings?.());
    this._hold(d.hand, (on) => this.h.onHandbrake?.(on ? 1 : 0));
    d.reset.addEventListener('click', () => this.h.onReset?.());
    this._hold(d.steerLeft, (on) => this._steer('left', on));
    this._hold(d.steerRight, (on) => this._steer('right', on));

    // A button clicked with the mouse or a finger must not keep the keyboard focus: otherwise
    // the next Space (gas) or Enter (engine) would also "press" that button again.
    this.root.addEventListener('click', (e) => {
      const button = e.target.closest?.('button');
      if (button && e.detail > 0) button.blur();
    });
  }

  /** Press-and-hold control that also works with touch and releases cleanly. */
  _hold(button, fn) {
    let active = false;
    const set = (on) => {
      if (active === on) return;
      active = on;
      button.classList.toggle('is-down', on);
      fn(on);
    };
    button.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      button.setPointerCapture(e.pointerId);
      set(true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(type, () => set(false));
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    // Keyboard users: Space / Enter on the focused control.
    button.addEventListener('keydown', (e) => {
      if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        set(true);
      }
    });
    button.addEventListener('keyup', (e) => {
      if (e.code === 'Space' || e.code === 'Enter') {
        e.stopPropagation();
        set(false);
      }
    });
    button.addEventListener('blur', () => set(false));
  }

  /** Left and right can be held together: they cancel. */
  _steer(side, on) {
    this._steerKeys[side] = on;
    this.dom.steerLeft.classList.toggle('is-down', this._steerKeys.left);
    this.dom.steerRight.classList.toggle('is-down', this._steerKeys.right);
    this.h.onSteer?.((this._steerKeys.left ? 1 : 0) - (this._steerKeys.right ? 1 : 0));
  }

  /** 'show' on the turntable, 'ride' on the street: other panels, other keys. */
  setMode(mode) {
    this.mode = mode;
    const ride = mode === 'ride';
    this.root.classList.toggle('is-ride', ride);
    this.dom.ride.setAttribute('aria-pressed', ride ? 'true' : 'false');
    this.dom.rideLabel.textContent = ride ? 'Garaj' : 'Poyga';
    this.dom.ride.setAttribute('aria-label', ride ? 'Garajga qaytish' : 'Poyga trassasiga chiqish');
    this._steerKeys.left = this._steerKeys.right = false;
    this._steer('left', false);
    this._space(false);
    if (ride) this.setCreditsOpen(false);
  }

  /** Drift mode on the button (ride). */
  setDrift(on) {
    this.dom.drift.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  /**
   * Space is the brake: on the street the handbrake (as in driving games: the one that locks the
   * rear wheels and starts a slide), in the hall the footbrake.
   */
  _space(on) {
    if (on === !!this._spaceAs) return;
    if (on) {
      this._spaceAs = this.mode === 'ride' ? 'hand' : 'brake';
    } else if (!this._spaceAs) {
      return;
    }
    const as = this._spaceAs;
    if (!on) this._spaceAs = null;
    if (as === 'hand') {
      this.dom.hand.classList.toggle('is-down', on);
      this.h.onHandbrake?.(on ? 1 : 0);
    } else {
      this.dom.brake.classList.toggle('is-down', on);
      this.h.onBrake(on ? 1 : 0);
    }
  }

  /** The street the car is on and the sight near by (ride). */
  setWhere(street, sight) {
    this.dom.whereStreet.textContent = street || 'Samarqand';
    this.dom.whereSight.textContent = sight || '';
  }

  get mapCanvas() {
    return this.dom.minimap;
  }

  /**
   * The street's keys, as Forza Horizon 5 has them on a keyboard: W throttle, S brake and
   * reverse, A D steer, Space handbrake, E Q gears, Shift clutch, R rewind, Tab camera, the
   * arrows look round, M map, T telemetry, H horn; Enter the engine, F drift mode.
   */
  _rideKey(c, down) {
    const h = this.h;
    switch (c) {
      case 'KeyW':
        this.dom.gas.classList.toggle('is-down', down);
        h.onThrottle(down ? 1 : 0);
        break;
      case 'KeyS':
        this.dom.brake.classList.toggle('is-down', down);
        h.onBrake(down ? 1 : 0);
        break;
      case 'KeyA':
        this._steer('left', down);
        break;
      case 'KeyD':
        this._steer('right', down);
        break;
      case 'Space':
        this._space(down);
        break;
      case 'KeyE':
        if (down) h.onShift(1);
        break;
      case 'KeyQ':
        if (down) h.onShift(-1);
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        h.onClutch?.(down || this._keysDown.has('ShiftLeft') || this._keysDown.has('ShiftRight'));
        break;
      case 'KeyR':
        if (down) h.onRewind?.();
        break;
      case 'Tab':
      case 'KeyC':
        if (down) h.onCamera?.();
        break;
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowDown':
      case 'ArrowUp': {
        const look = { ArrowLeft: 'left', ArrowRight: 'right', ArrowDown: 'back', ArrowUp: 'front' };
        if (down) h.onLook?.(look[c]);
        else if (!['ArrowLeft', 'ArrowRight', 'ArrowDown'].some((k) => this._keysDown.has(k))) h.onLook?.(null);
        break;
      }
      case 'KeyM':
        if (down) h.onMap?.();
        break;
      case 'KeyT':
        if (down) h.onTelemetry?.();
        break;
      case 'KeyF':
        if (down) h.onDrift?.();
        break;
      case 'KeyH':
        this.dom.horn.classList.toggle('is-down', down);
        h.onHorn(down);
        break;
      case 'Enter':
        if (down) h.onStartStop();
        break;
      default:
    }
  }

  _bindKeys() {
    const viewKeys = Object.keys(VIEW_LABELS);
    const rideKeys = new Set(['Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    this._onKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const c = e.code;
      if (c === 'Escape') {
        this.setCreditsOpen(false);
        this.h.onEscape?.();
        return;
      }
      // Space / Enter on a control reached with Tab belong to that control alone.
      if ((c === 'Space' || c === 'Enter') && e.target.closest?.('button, a, input, select, textarea')) return;
      if (e.target.closest?.('input, select, textarea')) return;
      if (this.mode === 'ride') {
        if (rideKeys.has(c)) e.preventDefault();
        if (this._keysDown.has(c)) return;
        this._keysDown.add(c);
        this._rideKey(c, true);
        return;
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(c)) e.preventDefault();
      if (this._keysDown.has(c)) return;
      this._keysDown.add(c);
      if (c === 'ArrowUp' || c === 'KeyW') {
        this.dom.gas.classList.add('is-down');
        this.h.onThrottle(1);
      } else if (c === 'Space') {
        this._space(true);
      } else if (c === 'ArrowDown' || c === 'KeyS') {
        this.dom.brake.classList.add('is-down');
        this.h.onBrake(1);
      } else if (c === 'ArrowRight' || c === 'KeyD') {
        if (this.mode === 'ride') this._steer('right', true);
        else this.h.onShift(1);
      } else if (c === 'ArrowLeft' || c === 'KeyA') {
        if (this.mode === 'ride') this._steer('left', true);
        else this.h.onShift(-1);
      } else if (this.mode === 'ride' && c === 'KeyC') this.h.onCamera?.();
      else if (this.mode === 'ride' && c === 'KeyF') this.h.onDrift?.();
      else if (this.mode === 'ride' && c === 'KeyR') this.h.onReset?.();
      else if (c === 'KeyE' || c === 'Enter') this.h.onStartStop();
      else if (c === 'KeyH') {
        this.dom.horn.classList.add('is-down');
        this.h.onHorn(true);
      } else if (c === 'KeyM') this.h.onMute();
      else if (this.mode !== 'ride' && /^Digit[1-7]$/.test(c)) this.h.onView(viewKeys[Number(c.slice(5)) - 1]);
    };
    this._onKeyUp = (e) => {
      const c = e.code;
      const was = this._keysDown.delete(c);
      if (this.mode === 'ride') {
        if (was) this._rideKey(c, false);
        return;
      }
      if (c === 'ArrowUp' || c === 'KeyW') {
        this.dom.gas.classList.remove('is-down');
        this.h.onThrottle(0);
      } else if (c === 'Space') {
        this._space(false);
      } else if (c === 'ArrowDown' || c === 'KeyS') {
        this.dom.brake.classList.remove('is-down');
        this.h.onBrake(0);
      } else if (c === 'KeyH') {
        this.dom.horn.classList.remove('is-down');
        this.h.onHorn(false);
      } else if (c === 'ArrowRight' || c === 'KeyD') {
        if (this.mode === 'ride') this._steer('right', false);
      } else if (c === 'ArrowLeft' || c === 'KeyA') {
        if (this.mode === 'ride') this._steer('left', false);
      }
    };
    this._onBlur = () => {
      // Keys released while the window was unfocused never fire keyup.
      this._keysDown.clear();
      this._space(false);
      this.h.onThrottle(0);
      this.h.onBrake(0);
      this.h.onHandbrake?.(0);
      this.h.onClutch?.(false);
      this.h.onLook?.(null);
      this.h.onHorn(false);
      this._steerKeys.left = this._steerKeys.right = false;
      this._steer('left', false);
      for (const b of [this.dom.gas, this.dom.brake, this.dom.horn, this.dom.hand]) b.classList.remove('is-down');
    };
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  /** Fill the info block, paints and views for a car. */
  setCar(config, index, total, shots) {
    const d = this.dom;
    d.make.innerHTML = '';
    const year = el('span', { class: 'info__year' });
    year.textContent = ` · ${config.year}`;
    d.make.append(config.make, year);
    d.name.textContent = config.name;
    d.layout.textContent = config.layout;
    d.blurb.textContent = config.blurb;
    d.specs.innerHTML = '';
    for (const [k, v] of config.specs) {
      const row = el('div', { class: 'specs__row' });
      row.append(el('dt', {}, k), el('dd', {}, v));
      d.specs.append(row);
    }
    d.paints.innerHTML = '';
    config.paint.options.forEach((p, i) => {
      const b = el('button', {
        class: 'swatch',
        type: 'button',
        role: 'radio',
        'aria-checked': i === 0 ? 'true' : 'false',
        'aria-label': p.name,
        title: p.name,
        style: `--c:${p.hex}`,
      });
      b.addEventListener('click', () => this.h.onPaint(i));
      d.paints.append(b);
    });
    d.paintName.textContent = config.paint.options[0].name;
    d.carCount.textContent = `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    d.carnav.hidden = total < 2;

    d.creditsList.innerHTML = '';
    const sources = [
      ['3D model', config.credit?.replace(/^Model:\s*/, '')],
      ['Ovoz', config.audioCredit],
      ['Shinalar ovozi', '“Skids & Screeches Tarmac” · Pole Position Production · Sonniss #GameAudioGDC'],
      ['Navigator ovozi', 'Sun’iy nutq: Microsoft Edge TTS, ru-RU Svetlana (edge-tts orqali)'],
      ['Signal', config.hornCredit],
      ['Yorug‘lik', '“Empty Warehouse 01” HDRI · Poly Haven · CC0'],
      ['Shahar xaritasi', '© OpenStreetMap contributors · ODbL'],
      ['Yodgorliklar', 'Registon, Bibixonim va Go‘ri Amir skanlari: Global Digital Heritage · CC BY-NC 4.0 (notijorat)'],
      ['Sirtlar, barglar', 'Asfalt, plitka, yer, suvoq, tom va barg fotolari · Poly Haven · CC0'],
      ['Osmon', '“Kloofendal 48d Partly Cloudy (Pure Sky)” · Poly Haven · CC0'],
      ['Shrift', 'Barlow · Jeremy Tribby · SIL OFL 1.1'],
    ];
    for (const [k, v] of sources) {
      if (!v) continue;
      const dt = el('dt');
      dt.textContent = k;
      const dd = el('dd');
      dd.textContent = v;
      d.creditsList.append(dt, dd);
    }

    d.views.innerHTML = '';
    shots.forEach((name, i) => {
      const b = el('button', { class: 'chip', type: 'button', 'data-view': name, 'aria-pressed': i === 0 ? 'true' : 'false' });
      b.innerHTML = `<i>${i + 1}</i>${VIEW_LABELS[name] ?? name}`;
      b.addEventListener('click', () => this.h.onView(name));
      d.views.append(b);
    });
  }

  setPaint(index, name) {
    [...this.dom.paints.children].forEach((b, i) => b.setAttribute('aria-checked', i === index ? 'true' : 'false'));
    this.dom.paintName.textContent = name;
  }

  setView(name) {
    for (const b of this.dom.views.children) b.setAttribute('aria-pressed', b.dataset.view === name ? 'true' : 'false');
  }

  setCreditsOpen(open) {
    this.dom.credits.hidden = !open;
    this.dom.infoBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /**
   * Keep the text column out of the controls: when it would reach the START button, drop the
   * description first and the spec table second. Measured, so it holds for any window, any car
   * name and any text length.
   */
  fit() {
    if (this.mode === 'ride') return;
    const info = this.dom.info;
    info.classList.remove('is-tight', 'is-tighter');
    const limit = () => {
      const column = info.getBoundingClientRect();
      const controls = this.dom.left.getBoundingClientRect();
      return column.right + 14 > controls.left ? controls.top - 18 : window.innerHeight - 20;
    };
    if (info.getBoundingClientRect().bottom <= limit()) return;
    info.classList.add('is-tight');
    if (info.getBoundingClientRect().bottom > limit()) info.classList.add('is-tighter');
  }

  setMuted(muted) {
    this.dom.sound.setAttribute('aria-pressed', muted ? 'true' : 'false');
    this.dom.sound.classList.toggle('is-muted', muted);
  }

  /** Draw the dial for a redline (called per car). */
  setTach(redline) {
    this.ride.setTach(redline);
    this._rpmMax = Math.ceil((redline + 400) / 1000) * 1000;
    const max = this._rpmMax;
    const svg = this.dom.tach;
    svg.innerHTML = '';
    const add = (tag, attrs) => {
      const n = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      svg.append(n);
      return n;
    };
    const { from, sweep, r } = TACH;
    const degOf = (rpm) => from + (sweep * rpm) / max;
    add('path', { d: arcPath(from, from + sweep, r), class: 'tach__track' });
    add('path', { d: arcPath(degOf(redline), from + sweep, r), class: 'tach__red' });
    for (let rpm = 0; rpm <= max; rpm += 500) {
      const major = rpm % 1000 === 0;
      const deg = degOf(rpm);
      const [x0, y0] = polar(deg, r - (major ? 13 : 7));
      const [x1, y1] = polar(deg, r - 1.5);
      add('line', {
        x1: x0.toFixed(2),
        y1: y0.toFixed(2),
        x2: x1.toFixed(2),
        y2: y1.toFixed(2),
        class: `tach__tick${major ? ' tach__tick--major' : ''}${rpm >= redline ? ' tach__tick--red' : ''}`,
      });
      if (major) {
        const [tx, ty] = polar(deg, r - 26);
        const t = add('text', { x: tx.toFixed(2), y: (ty + 4.2).toFixed(2), class: `tach__num${rpm >= redline ? ' tach__num--red' : ''}` });
        t.textContent = String(rpm / 1000);
      }
    }
    this._needle = add('g', { class: 'tach__needle' });
    const mk = (tag, attrs) => {
      const n = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      this._needle.append(n);
    };
    // Drawn pointing along +x; rotated about the hub.
    mk('path', { d: `M${TACH.cx - 16} ${TACH.cy - 2.2}L${TACH.cx + r - 6} ${TACH.cy - 0.7}L${TACH.cx + r - 6} ${TACH.cy + 0.7}L${TACH.cx - 16} ${TACH.cy + 2.2}Z` });
    this._needleDeg = -1;
    this.update({ rpm: 0, gear: 0, speedKmh: 0, redline, state: 'off', shifting: false });
  }

  /** Per-frame readouts. Touches the DOM only when a value changes. */
  update({ rpm, gear, speedKmh, redline, state, shifting }) {
    const deg = TACH.from + (TACH.sweep * Math.min(rpm, this._rpmMax)) / this._rpmMax;
    if (Math.abs(deg - this._needleDeg) > 0.05) {
      this._needleDeg = deg;
      this._needle.style.transform = `rotate(${deg.toFixed(2)}deg)`;
    }
    const gearText = gear === 0 ? 'N' : String(gear); // 'R' comes as it is
    if (gearText !== this._gearText) {
      this._gearText = gearText;
      this.dom.gear.textContent = gearText;
    }
    const speedText = String(Math.round(speedKmh));
    if (speedText !== this._speedText) {
      this._speedText = speedText;
      this.dom.speed.textContent = speedText;
    }
    const rpmText = String(Math.round(rpm / 10) * 10);
    if (rpmText !== this._rpmText) {
      this._rpmText = rpmText;
      this.dom.rpm.textContent = rpmText;
    }
    const hot = state === 'running' && rpm > redline * 0.93;
    if (hot !== this._hot) {
      this._hot = hot;
      this.dom.cluster.classList.toggle('is-hot', hot);
    }
    if (shifting !== this._shifting) {
      this._shifting = shifting;
      this.dom.gear.classList.toggle('is-shifting', shifting);
    }
    if (state !== this._state) {
      this._state = state;
      const on = state === 'running' || state === 'starting';
      this.dom.start.setAttribute('aria-pressed', on ? 'true' : 'false');
      this.dom.start.dataset.state = state;
      this.dom.startLabel.textContent = on ? 'STOP' : 'START';
      this.dom.cluster.classList.toggle('is-live', on);
    }
  }

  toast(message) {
    const t = this.dom.toast;
    t.textContent = message;
    t.classList.add('is-on');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('is-on'), 2200);
  }

  /**
   * Space the 3D picture must leave for the panels, in CSS pixels per side. The text column and
   * the chips are see-through, so they count for only part of their width.
   */
  insets() {
    if (this.mode === 'ride') {
      // On the street the picture is whole, as in the game; on a touch screen the car is kept
      // above the controls under the thumbs.
      if (!window.matchMedia('(pointer: coarse)').matches) return { left: 0, right: 0, top: 0, bottom: 0 };
      const pads = this.dom.cockpit.getBoundingClientRect();
      return { left: 0, right: 0, top: 0, bottom: Math.max(0, Math.round((window.innerHeight - pads.top) * 0.8)) };
    }
    const W = window.innerWidth;
    const H = window.innerHeight;
    const cockpit = this.dom.cockpit.getBoundingClientRect();
    const info = this.dom.info.getBoundingClientRect();
    const views = this.dom.views.getBoundingClientRect();
    if (H <= 520) {
      // Phone on its side: the car takes the band between the top bar and the controls.
      return { left: Math.round(info.right * 0.45), right: 0, top: 46, bottom: Math.round((H - cockpit.top) * 0.9) };
    }
    if (W >= 900) {
      return {
        left: Math.round(info.right * 0.8),
        right: Math.round((W - views.left) * 0.55),
        top: 0,
        bottom: Math.round((H - cockpit.top) * 0.7),
      };
    }
    // Phones: the free band between the title block and the view chips.
    return { left: 0, right: 0, top: Math.round(info.bottom), bottom: Math.round(H - views.top) };
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('pointerdown', this._onDocDown);
    clearTimeout(this._toastTimer);
    this.root.innerHTML = '';
  }
}
