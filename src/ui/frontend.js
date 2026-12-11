// The game's front end, laid out the way combat racers lay theirs out (the menus of the genre,
// with a look of our own): the intro, a title, the main menu over the car on its floor, the events,
// the garage, the options, the credits, and in a race the pause menu and the results. Keyboard
// first (arrows, Enter, Esc), the mouse works too. Plain DOM over the 3D stage.
import { CARS, SHOTS } from '../cars.js';
import { EVENTS, TRACK_INFO, readRecord } from '../game/events.js';
import { ORDER, PRESETS } from '../game/graphics.js';
import { sampleLoop } from '../game/trackGeom.js';
import { Intro, INTRO } from '../scene/intro.js';
import { UiSounds } from '../audio/uiSounds.js';
import { Multiplayer } from './multiplayer.js';
import { lanAvailable } from '../net/transport.js';

const ELECTRON = /Electron/i.test(navigator.userAgent);
const ATTRACT = ['hero', 'side', 'rear', 'front'];
const PLACE = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** 83.456 s → "1:23.456"; none → "-:--.---" */
export function clock(s) {
  if (!Number.isFinite(s)) return '-:--.---';
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(3).padStart(6, '0')}`;
}

/** A gap to the leader as a timing screen writes it: +8.443, +1:02.310. */
const gap = (s) => `+${s < 60 ? s.toFixed(3) : clock(s)}`;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const CONTROLS = [
  ['Drive', [['W', 'Throttle'], ['S', 'Brake · reverse'], ['A  D', 'Steer'], ['Space', 'Handbrake'], ['E  Q', 'Gear up · down (manual)'], ['Shift', 'Clutch']]],
  ['Fight', [['X  or  Left mouse', 'Fire forward'], ['Z  or  Right mouse', 'Fire backward'], ['V  or  Wheel', 'Swap weapons']]],
  ['View', [['Tab', 'Camera'], ['←  ↓  →', 'Look left · back · right'], ['T', 'Telemetry']]],
  ['Race', [['R', 'Rewind'], ['F', 'Drift mode'], ['H', 'Horn'], ['Esc', 'Pause']]],
];

const CREDITS = [
  ['Cars', [
    ['BMW M4 Coupé', '“BMW M4 f82” by Black Snow · Sketchfab · CC BY 4.0'],
    ['Lamborghini Aventador SVJ', '“Lamborghini Aventador with Interior” by BlackCube · Sketchfab · CC BY 4.0'],
    ['Concept GT', '“Car Concept” · Khronos Group / Eric Chadwick (Darmstadt Graphics Group) · CC BY 4.0'],
    ['Daewoo Nexia 2', '“Daewoo Nexia 2” by Q.SARDOR · Sketchfab · CC BY 4.0'],
  ]],
  ['Port Nocturne', [
    ['Ship, cranes, buildings, yard', 'Sketchfab models under CC BY 4.0, each listed with its author in CREDITS.md'],
    ['Surfaces', 'Asphalt, concrete and steel photographs · Poly Haven · CC0'],
    ['Sky and light', 'Poly Haven HDRIs · CC0'],
  ]],
  ['The fight', [
    ['Rocket, mine, weapon pod', '“Hasta Missile” by pocolov, “Rusted WW2 Landmine” by Skipperino, “Power cell” by RiZoRuS77 · Sketchfab · CC BY 4.0'],
    ['Fire, smoke, explosions', 'Unity Labs flipbooks (CC0) · Kenney particle packs (CC0)'],
    ['Weapon icons', 'game-icons.net by Lorc · CC BY 3.0'],
  ]],
  ['Sound', [
    ['Engines, horns', 'Real recordings of each car · Sonniss #GameAudioGDC bundles'],
    ['Crashes, weapons, the port at night', 'Sonniss #GameAudioGDC bundles 2016-2024 · royalty free'],
    ['Tyres', '“Skids & Screeches Tarmac” · Pole Position Production'],
  ]],
  ['Show floor', [
    ['Light', '“Empty Warehouse 01” HDRI · Poly Haven · CC0'],
    ['Type', 'Barlow and Barlow Condensed · Jeremy Tribby · SIL OFL 1.1'],
    ['Engine', 'three.js · Electron'],
  ]],
];

export class FrontEnd {
  /** @param {import('../main.js').App} app */
  constructor(app) {
    this.app = app;
    this.stage = app.stage;
    this.sounds = new UiSounds(app.audio);
    this.screen = null; // the menu screen on show, or null (in a race, during the intro)
    this.back = []; // the screens behind this one, for Esc
    this._memo = {}; // the item each screen had in focus, for coming back to it
    this.intro = null;
    this.attract = { on: false, t: 0, i: 0 };
    this.inRace = false;
    this.paused = false;
    this._build();
    this.mp = new Multiplayer(this);
    this._bindKeys();
  }

  // --- structure ---------------------------------------------------------------------------------

  _build() {
    const root = document.createElement('div');
    root.className = 'fe';
    root.innerHTML = `
      <div class="fe-shade" aria-hidden="true"></div>
      <section class="fe-screen fe-title" data-screen="title" hidden>
        <div class="fe-logo" aria-label="Car Show, combat racing">
          <div class="fe-logo__word"><span>CAR</span><span>SHOW</span></div>
          <div class="fe-logo__rule"></div>
          <div class="fe-logo__tag">COMBAT RACING</div>
        </div>
        <button class="fe-press" type="button" data-act="enter">PRESS <kbd>ENTER</kbd></button>
      </section>

      <section class="fe-screen fe-main" data-screen="main" hidden>
        <div class="fe-side">
          <div class="fe-mark"><b>CAR SHOW</b><span>COMBAT RACING</span></div>
          <nav class="fe-list" aria-label="Main menu">
            <button type="button" class="fe-item" data-act="events"><i>01</i><b>Race</b><small>Pick an event and take the grid</small></button>
            <button type="button" class="fe-item" data-act="multiplayer"><i>02</i><b>Multiplayer</b><small>Race friends online or on one network</small></button>
            <button type="button" class="fe-item" data-act="garage"><i>03</i><b>Garage</b><small>Your car, its paint, its sound</small></button>
            <button type="button" class="fe-item" data-act="options"><i>04</i><b>Options</b><small>Graphics, sound and controls</small></button>
            <button type="button" class="fe-item" data-act="credits"><i>05</i><b>Credits</b><small>The models, sounds and textures behind the game</small></button>
            ${ELECTRON ? '<button type="button" class="fe-item" data-act="quit"><i>06</i><b>Quit</b><small>Close the game</small></button>' : ''}
          </nav>
        </div>
        <aside class="fe-plate" id="fe-plate"></aside>
      </section>

      <section class="fe-screen fe-events" data-screen="events" hidden>
        <header class="fe-head"><i>RACE</i><h2 id="fe-track-name"></h2><p id="fe-track-where"></p></header>
        <div class="fe-events__body">
          <div class="fe-track">
            <svg class="fe-track__map" id="fe-track-map" viewBox="0 0 400 300" aria-hidden="true"></svg>
            <dl class="fe-track__facts" id="fe-track-facts"></dl>
            <p class="fe-track__detail" id="fe-track-detail"></p>
          </div>
          <div class="fe-cards" id="fe-cards" role="list"></div>
        </div>
      </section>

      <section class="fe-screen fe-garage" data-screen="garage" hidden>
        <header class="fe-head"><i>GARAGE</i><h2>Choose your car</h2></header>
        <div class="fe-garage__cars fe-list" id="fe-cars" role="list"></div>
        <aside class="fe-garage__info">
          <div class="fe-garage__make" id="fe-g-make"></div>
          <h3 class="fe-garage__name" id="fe-g-name"></h3>
          <div class="fe-garage__layout" id="fe-g-layout"></div>
          <dl class="fe-specs" id="fe-g-specs"></dl>
          <div class="fe-paint"><span>Paint · <b id="fe-g-paint"></b></span><div class="fe-paint__row" id="fe-g-swatches"></div></div>
          <p class="fe-garage__engine" id="fe-g-engine"><kbd>E</kbd> Start the engine <kbd>W</kbd> Hold to rev</p>
        </aside>
      </section>

      <section class="fe-screen fe-options" data-screen="options" hidden>
        <header class="fe-head"><i>OPTIONS</i><h2>Settings</h2></header>
        <div class="fe-tabs" role="tablist">
          <button type="button" class="fe-tab" data-tab="graphics" role="tab">Graphics</button>
          <button type="button" class="fe-tab" data-tab="audio" role="tab">Sound</button>
          <button type="button" class="fe-tab" data-tab="controls" role="tab">Controls</button>
        </div>
        <div class="fe-panel" id="fe-opt-graphics"></div>
        <div class="fe-panel" id="fe-opt-audio" hidden></div>
        <div class="fe-panel fe-controls" id="fe-opt-controls" hidden></div>
      </section>

      <section class="fe-screen fe-credits" data-screen="credits" hidden>
        <header class="fe-head"><i>CREDITS</i><h2>Made with</h2></header>
        <div class="fe-credits__list" id="fe-credits-list"></div>
      </section>

      ${Multiplayer.markup(lanAvailable())}

      <section class="fe-screen fe-pause" data-screen="pause" hidden>
        <div class="fe-pause__box">
          <h2>Paused</h2>
          <p id="fe-pause-what"></p>
          <nav class="fe-list fe-list--compact">
            <button type="button" class="fe-item" data-act="resume"><b>Resume</b></button>
            <button type="button" class="fe-item" data-act="restart"><b>Restart race</b></button>
            <button type="button" class="fe-item" data-act="options"><b>Options</b></button>
            <button type="button" class="fe-item" data-act="leave"><b>Quit to menu</b></button>
          </nav>
        </div>
      </section>

      <section class="fe-screen fe-results" data-screen="results" hidden>
        <header class="fe-head"><i>RESULTS</i><h2 id="fe-res-title"></h2><p id="fe-res-sub"></p></header>
        <div class="fe-results__hero" id="fe-res-hero"></div>
        <table class="fe-table" id="fe-res-table"></table>
        <nav class="fe-list fe-list--row">
          <button type="button" class="fe-item" data-act="again"><b>Race again</b></button>
          <button type="button" class="fe-item" data-act="continue"><b>Continue</b></button>
        </nav>
      </section>

      <footer class="fe-hints" id="fe-hints" hidden></footer>
      <div class="gfx-fps fe-fps" id="fe-fps" hidden></div>
    `;
    document.getElementById('app').append(root);
    this.root = root;
    this.$ = (s) => root.querySelector(s);
    this.screens = Object.fromEntries([...root.querySelectorAll('[data-screen]')].map((s) => [s.dataset.screen, s]));
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b || !root.contains(b)) return;
      if (e.detail > 0) b.blur();
      this._activate(b);
    });
    // Only a mouse that really moves takes the focus: a screen that changes under a resting
    // pointer would otherwise steal it from the keys (pointerover fires on a layout change too).
    root.addEventListener('pointermove', (e) => {
      if (!e.movementX && !e.movementY) return;
      const b = e.target.closest('.fe-item, .fe-card, .fe-row');
      if (b && this._items().includes(b)) this._focus(this._items().indexOf(b), false);
    });
    this._buildCredits();
    this._buildControls();
  }

  _buildCredits() {
    this.$('#fe-credits-list').innerHTML = CREDITS.map(
      ([h, rows]) => `<section><h3>${esc(h)}</h3><dl>${rows.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>`,
    ).join('');
  }

  _buildControls() {
    this.$('#fe-opt-controls').innerHTML = CONTROLS.map(
      ([h, rows]) => `<section><h3>${esc(h)}</h3><dl>${rows.map(([k, v]) => `<div><dt>${k.split('  ').map((x) => (x === 'or' ? '<em>or</em>' : `<kbd>${esc(x)}</kbd>`)).join('')}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></section>`,
    ).join('');
  }

  // --- the way in --------------------------------------------------------------------------------

  /** After the first car is on the floor: the intro, then the title. */
  boot() {
    document.getElementById('ui').classList.add('is-game');
    this.root.classList.add('is-on');
    this.app.audio.unlock?.().catch(() => {});
    this.sounds.preload(['metal_hit', 'missile_fly', 'metal_big', 'pickup_a']);
    this.intro = new Intro(this.stage, {
      sound: (id, gain) => this.sounds.play(id, { gain }),
      onEngine: () => this.app.sim?.state === 'off' && this.app.toggleEngine(),
      onLogo: () => this.screens.title.classList.add('is-logo'),
      onPrompt: () => this.screens.title.classList.add('is-prompt'),
    });
    // the title's room for the name is kept from the first frame, so nothing jumps when it lands
    this._show('title', { intro: true });
    this.intro.begin();
  }

  /** Every frame (from the app's frame). */
  update(dt) {
    if (this.intro && !this.intro.done) {
      this.intro.update(dt);
      if (this.intro.done) this._introDone();
      return;
    }
    const a = this.attract;
    if (a.on && !this.inRace) {
      a.t += dt;
      if (a.t > 9) {
        a.t = 0;
        a.i = (a.i + 1) % ATTRACT.length;
        this.stage.rig.goTo(this.stage.resolveShot(SHOTS[ATTRACT[a.i]]), 4.5);
      }
    }
    const g = this.app.graphics;
    if (g?.showFps && this.inRace) {
      const t = `${Math.round(g.fps)} FPS`;
      if (this._fpsText !== t) this.$('#fe-fps').textContent = this._fpsText = t;
    }
  }

  _introDone() {
    this.intro.keepLights();
    this.screens.title.classList.add('is-logo', 'is-prompt');
    this._attract(true);
  }

  _attract(on) {
    this.attract.on = on;
    this.attract.t = 0;
  }

  // --- screens -----------------------------------------------------------------------------------

  /** Show a menu screen; `push` keeps the one now on show for Esc. */
  _show(name, { push = false, intro = false } = {}) {
    if (this.screen && this.screen !== name) this.mp?.left(this.screen);
    if (this.screen) this._memo[this.screen] = this._index;
    if (push && this.screen) this.back.push(this.screen);
    if (!push) this.back = [];
    for (const [k, s] of Object.entries(this.screens)) s.hidden = k !== name;
    this.screen = name;
    this.root.dataset.screen = name ?? '';
    this.root.classList.toggle('is-dim', ['events', 'options', 'credits', 'pause', 'results', 'online', 'lobby'].includes(name));
    this._fill(name);
    this._focus(0, false);
    this._hints(name);
    this.relayout();
    if (name === 'garage') {
      this._attract(false);
      this.stage.rig.goTo(this.stage.resolveShot(SHOTS.hero), 1.2);
    } else if (!this.inRace && !intro && !(this.intro && !this.intro.done)) this._attract(true);
  }

  /** The car clear of the panels of the screen on show (also after a resize). */
  relayout() {
    if (this.inRace) return;
    const W = window.innerWidth;
    const insets = {
      title: { left: 0, right: 0, top: 0, bottom: Math.round(window.innerHeight * 0.26) },
      main: { left: Math.min(620, Math.round(W * 0.38)), right: 0, top: 0, bottom: 0 },
      garage: { left: Math.min(360, Math.round(W * 0.22)), right: Math.min(440, Math.round(W * 0.27)), top: 0, bottom: 0 },
    }[this.screen] ?? { left: 0, right: 0, top: 0, bottom: 0 };
    this.stage.setInsets(insets);
  }

  _hide() {
    for (const s of Object.values(this.screens)) s.hidden = true;
    this.screen = null;
    this.root.dataset.screen = '';
    this.root.classList.remove('is-dim');
    this.$('#fe-hints').hidden = true;
  }

  _hints(name) {
    const h = this.$('#fe-hints');
    const sets = {
      title: null,
      main: '<kbd>↑</kbd><kbd>↓</kbd> Select <kbd>Enter</kbd> Confirm',
      events: '<kbd>←</kbd><kbd>→</kbd> Event <kbd>Enter</kbd> Race <kbd>Esc</kbd> Back',
      garage: '<kbd>↑</kbd><kbd>↓</kbd> Car <kbd>←</kbd><kbd>→</kbd> Paint <kbd>E</kbd> Engine <kbd>W</kbd> Rev <span>Drag to look around</span> <kbd>Esc</kbd> Back',
      options: '<kbd>↑</kbd><kbd>↓</kbd> Setting <kbd>←</kbd><kbd>→</kbd> Change <kbd>Tab</kbd> Next page <kbd>Esc</kbd> Back',
      credits: '<kbd>Esc</kbd> Back',
      pause: '<kbd>↑</kbd><kbd>↓</kbd> Select <kbd>Enter</kbd> Confirm <kbd>Esc</kbd> Resume',
      // the ways on sit side by side, or stacked in a window under 880 px tall (frontend.css)
      results: matchMedia('(max-height: 880px)').matches ? '<kbd>↑</kbd><kbd>↓</kbd> Select <kbd>Enter</kbd> Confirm' : '<kbd>←</kbd><kbd>→</kbd> Select <kbd>Enter</kbd> Confirm',
    };
    const text = sets[name] ?? this.mp?.hints(name) ?? '';
    h.innerHTML = text;
    h.hidden = !text;
  }

  /** The items the arrows move between, on the screen on show. */
  _items() {
    const s = this.screens[this.screen];
    if (!s) return [];
    if (this.screen === 'options') return [...this.$(`#fe-opt-${this._tab ?? 'graphics'}`).querySelectorAll('.fe-row')];
    if (this.screen === 'events') return [...s.querySelectorAll('.fe-card')];
    if (this.screen === 'garage') return [...s.querySelectorAll('.fe-car')];
    if (this.screen === 'online' || this.screen === 'lobby') return this.mp.items(this.screen);
    return [...s.querySelectorAll('.fe-item')].filter((b) => !b.hidden);
  }

  _focus(i, sound = true) {
    const items = this._items();
    if (!items.length) return;
    const k = ((i % items.length) + items.length) % items.length;
    if (sound && k !== this._index) this.sounds.play('pickup_a', { gain: 0.16, rate: 1.35 });
    this._index = k;
    items.forEach((b, j) => b.classList.toggle('is-focus', j === k));
    if (this.screen === 'garage' && sound) this._pickCar(k);
  }

  _activate(b) {
    const act = b.dataset.act;
    const tab = b.dataset.tab;
    if (tab) return this._setTab(tab);
    if (b.classList.contains('fe-card')) return this._race(EVENTS[Number(b.dataset.i)]);
    if (b.classList.contains('fe-car')) return this._pickCar(Number(b.dataset.i), true);
    if (b.dataset.swatch !== undefined) return this._paint(Number(b.dataset.swatch));
    if (b.dataset.mp || b.dataset.mpset) {
      if (b.disabled) return;
      this.sounds.play('pickup_a', { gain: 0.3, rate: 0.95 });
      return this.mp.activate(b);
    }
    if (b.closest('.fe-row')) return; // a setting's own buttons handle themselves
    this.sounds.play('pickup_a', { gain: 0.3, rate: 0.95 });
    switch (act) {
      case 'enter':
        return this._show('main');
      case 'events':
      case 'garage':
      case 'options':
      case 'credits':
        return this._show(act, { push: true });
      case 'multiplayer':
        return this._show(this.mp.on ? 'lobby' : 'online', { push: !this.mp.on });
      case 'quit':
        return window.close();
      case 'resume':
        return this.pause(false);
      case 'restart':
        this.pause(false);
        return this.app.ride?.restart();
      case 'leave':
        return this.leaveRace();
      case 'again':
        this._hide();
        this._quietHud(false);
        this.app.ride?.restart();
        return;
      case 'continue':
        return this.leaveRace();
      default:
    }
  }

  _goBack() {
    if (this.screen === 'pause') return this.pause(false);
    if (this.screen === 'lobby') return this.mp.back();
    if (this.screen === 'title' || this.screen === 'results') return;
    if (this.screen === 'main') return;
    const prev = this.back.pop() ?? (this.inRace ? 'pause' : 'main');
    const behind = [...this.back];
    this.sounds.play('pickup_a', { gain: 0.22, rate: 0.8 });
    if (this.screen === 'garage') this.app.setThrottle(0);
    this._show(prev);
    this.back = behind;
    // back on the item you left from, as you left it
    if (prev === 'main' || prev === 'pause') this._focus(this._memo[prev] ?? 0, false);
  }

  _fill(name) {
    if (name === 'main') this._fillPlate();
    if (name === 'events') this._fillEvents();
    if (name === 'garage') this._fillGarage();
    if (name === 'options') this._setTab(this._tab ?? 'graphics');
    if (name === 'pause') this.$('#fe-pause-what').textContent = this._eventLine(this.app.event);
    if (name === 'online' || name === 'lobby') this.mp.fill(name);
  }

  _eventLine(ev) {
    if (!ev) return '';
    return `${TRACK_INFO[ev.track]?.name ?? ''} · ${ev.kind}`;
  }

  // --- main menu: the car on the floor -----------------------------------------------------------

  _fillPlate() {
    const c = this.app.config;
    if (!c) return;
    const paint = c.paint.options[this.app.paintIndex ?? 0];
    this.$('#fe-plate').innerHTML = `
      <i>YOUR CAR</i>
      <div class="fe-plate__make">${esc(c.make)} <span>${esc(c.year)}</span></div>
      <div class="fe-plate__name">${esc(c.name)}</div>
      <div class="fe-plate__paint"><b style="--c:${paint.hex}"></b>${esc(paint.name)}</div>`;
  }

  // --- events --------------------------------------------------------------------------------------

  _fillEvents() {
    const ev = EVENTS[0];
    const info = TRACK_INFO[ev.track];
    this.$('#fe-track-name').textContent = info.name;
    this.$('#fe-track-where').textContent = info.where;
    this.$('#fe-track-detail').textContent = info.detail;
    // the circuit from its own centre line, north up, fitted into the box
    if (!this._map) {
      const loop = sampleLoop(info.points, 6);
      const xs = loop.x;
      const zs = loop.z;
      const minX = Math.min(...xs);
      const maxX = Math.max(...xs);
      const minZ = Math.min(...zs);
      const maxZ = Math.max(...zs);
      const k = Math.min(360 / (maxX - minX), 260 / (maxZ - minZ));
      const ox = 200 - ((minX + maxX) / 2) * k;
      const oz = 150 - ((minZ + maxZ) / 2) * k;
      const pts = [];
      for (let i = 0; i < loop.count; i++) pts.push(`${(xs[i] * k + ox).toFixed(1)},${(zs[i] * k + oz).toFixed(1)}`);
      const sx = xs[Math.round(240 / 6) % loop.count] * k + ox;
      const sz = zs[Math.round(240 / 6) % loop.count] * k + oz;
      this._map = { pts: pts.join(' '), start: [sx, sz], length: loop.length };
    }
    this.$('#fe-track-map').innerHTML = `
      <polyline class="fe-map__base" points="${this._map.pts}" />
      <polyline class="fe-map__line" points="${this._map.pts}" pathLength="1000" />
      <circle class="fe-map__start" cx="${this._map.start[0].toFixed(1)}" cy="${this._map.start[1].toFixed(1)}" r="5" />`;
    this.$('#fe-track-facts').innerHTML = `
      <div><dt>Length</dt><dd>${(this._map.length / 1000).toFixed(2)} km</dd></div>
      <div><dt>Time</dt><dd>Blue hour</dd></div>
      <div><dt>Surface</dt><dd>Asphalt, concrete</dd></div>`;
    const car = this.app.config?.id;
    this.$('#fe-cards').innerHTML = EVENTS.map((e, i) => {
      const rec = readRecord(e.id, car);
      const best = rec ? `${e.rivals ? `<b>${PLACE(rec.place)}</b>` : ''}<span>${clock(rec.total)}</span><span>Lap ${clock(rec.lap)}</span>` : '<span>No record yet</span>';
      return `<button type="button" class="fe-card" data-i="${i}" role="listitem">
        <i>${String(i + 1).padStart(2, '0')}</i>
        <b class="fe-card__kind">${esc(e.kind)}</b>
        <span class="fe-card__tags">${e.tags.map((t) => `<em>${esc(t)}</em>`).join('')}</span>
        <p>${esc(e.blurb)}</p>
        <span class="fe-card__best"><small>Your best</small>${best}</span>
      </button>`;
    }).join('');
  }

  async _race(ev) {
    this.sounds.play('metal_big', { gain: 0.45 });
    this._hide();
    this._attract(false);
    this.inRace = true;
    this.root.classList.add('is-race');
    await this.app.startRace(ev);
    if (!this.app.ride?.active) {
      // it did not load: back to the events
      this.inRace = false;
      this.root.classList.remove('is-race');
      this._show('events');
    }
  }

  // --- garage --------------------------------------------------------------------------------------

  _fillGarage() {
    this.$('#fe-cars').innerHTML = CARS.map(
      (c, i) => `<button type="button" class="fe-car${i === this.app.index ? ' is-current' : ''}" data-i="${i}" role="listitem"><i>${String(i + 1).padStart(2, '0')}</i><b>${esc(c.make)}</b><span>${esc(c.name)}</span></button>`,
    ).join('');
    this._fillCarInfo();
    this._index = this.app.index;
    this._items().forEach((b, j) => b.classList.toggle('is-focus', j === this._index));
  }

  _fillCarInfo() {
    const c = this.app.config;
    if (!c) return;
    this.$('#fe-g-make').textContent = `${c.make} · ${c.year}`;
    this.$('#fe-g-name').textContent = c.name;
    this.$('#fe-g-layout').textContent = c.layout;
    this.$('#fe-g-specs').innerHTML = c.specs.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('');
    const i = this.app.paintIndex ?? 0;
    this.$('#fe-g-paint').textContent = c.paint.options[i].name;
    this.$('#fe-g-swatches').innerHTML = c.paint.options
      .map((p, k) => `<button type="button" class="fe-swatch${k === i ? ' is-on' : ''}" data-swatch="${k}" style="--c:${p.hex}" aria-label="${esc(p.name)}" title="${esc(p.name)}"></button>`)
      .join('');
    this.$('#fe-cars').querySelectorAll('.fe-car').forEach((b, k) => b.classList.toggle('is-current', k === this.app.index));
  }

  async _pickCar(i, confirm = false) {
    if (i === this.app.index) {
      clearTimeout(this._carTimer);
      return;
    }
    clearTimeout(this._carTimer);
    // a short wait, so running down the list does not load every car on the way
    this._carTimer = setTimeout(async () => {
      if (this.screen !== 'garage') return;
      this.screens.garage.classList.add('is-loading');
      await this.app.loadCar(i);
      this.app.paintIndex = 0;
      this.screens.garage.classList.remove('is-loading');
      this._fillCarInfo();
      this.stage.rig.goTo(this.stage.resolveShot(SHOTS.hero), 1.2);
    }, confirm ? 0 : 420);
  }

  _paint(k) {
    const c = this.app.config;
    const n = c.paint.options.length;
    const i = ((k % n) + n) % n;
    this.app.paintIndex = i;
    this.app.setPaint(i);
    this.sounds.play('pickup_a', { gain: 0.2, rate: 1.1 });
    this._fillCarInfo();
  }

  // --- options -------------------------------------------------------------------------------------

  _setTab(tab) {
    this._tab = tab;
    for (const t of ['graphics', 'audio', 'controls']) {
      this.$(`#fe-opt-${t}`).hidden = t !== tab;
      this.$(`.fe-tab[data-tab="${t}"]`).classList.toggle('is-on', t === tab);
    }
    if (tab === 'graphics') this._fillGraphics();
    if (tab === 'audio') this._fillAudio();
    this._focus(0, false);
  }

  _row(key, label, valueHtml, hint = '') {
    return `<div class="fe-row" data-key="${key}"><span class="fe-row__label">${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span><span class="fe-row__value">${valueHtml}</span></div>`;
  }

  _seg(key, options, value) {
    return `<span class="fe-seg">${options.map(([v, t]) => `<button type="button" data-set="${key}" data-v="${v}" class="${String(value) === String(v) ? 'is-on' : ''}">${esc(t)}</button>`).join('')}</span>`;
  }

  _fillGraphics() {
    const g = this.app.graphics;
    const v = g.values;
    const names = { auto: 'Auto', low: 'Low', medium: 'Medium', high: 'High', ultra: 'Ultra' };
    const active = g.mode === 'auto' ? 'auto' : g.mode === 'preset' ? g.preset : 'custom';
    const gpu = String(this.stage.gpu ?? '');
    const card = (gpu.match(/ANGLE \([^,]+,\s*([^,(]+)/)?.[1] ?? gpu).trim();
    this.$('#fe-opt-graphics').innerHTML = [
      this._row('preset', 'Quality', this._seg('preset', ['auto', ...ORDER].map((p) => [p, names[p]]), active), g.mode === 'auto' ? `Auto picked ${names[g.preset]} for this card` : ''),
      this._row('scale', 'Resolution', `<span class="fe-range"><input type="range" min="50" max="100" step="5" value="${Math.round(v.scale * 100)}" data-set="scale"><b>${Math.round(v.scale * 100)}%</b></span>`),
      this._row('shadows', 'Shadows', this._seg('shadows', [[0, 'Off'], [2048, 'Medium'], [4096, 'High']], v.shadows)),
      this._row('post', 'Effects', this._seg('post', [['off', 'Off'], ['bloom', 'Glow'], ['full', 'Full (AO)']], v.post)),
      this._row('blur', 'Wheel motion blur', this._seg('blur', [[1, 'Off'], [4, 'Medium'], [8, 'High']], v.blur)),
      this._row('fps', 'Frame counter', this._seg('fps', [[0, 'Off'], [1, 'On']], g.showFps ? 1 : 0)),
      card ? `<p class="fe-note">Graphics card: <b>${esc(card)}</b>${this.stage.gpuWeak ? ' (built-in)' : ''}</p>` : '',
    ].join('');
    this._wireRows(this.$('#fe-opt-graphics'));
  }

  _fillAudio() {
    const a = this.app.audio;
    const vol = Math.round((a.volume ?? 0.9) * 100);
    this.$('#fe-opt-audio').innerHTML = [
      this._row('volume', 'Master volume', `<span class="fe-range"><input type="range" min="0" max="100" step="5" value="${vol}" data-set="volume"><b>${vol}%</b></span>`),
      this._row('mute', 'Sound', this._seg('mute', [[0, 'On'], [1, 'Muted']], this.app.muted ? 1 : 0)),
    ].join('');
    this._wireRows(this.$('#fe-opt-audio'));
  }

  _wireRows(panel) {
    panel.querySelectorAll('[data-set]').forEach((el) => {
      const key = el.dataset.set;
      if (el.tagName === 'INPUT') el.addEventListener('input', () => this._set(key, Number(el.value)));
      else el.addEventListener('click', () => this._set(key, el.dataset.v));
    });
  }

  /** One setting changed (from a click, a slider or the arrows). */
  _set(key, value) {
    const g = this.app.graphics;
    switch (key) {
      case 'preset':
        g.choose(value);
        break;
      case 'scale':
        g.set('scale', Number(value) / 100);
        break;
      case 'shadows':
      case 'blur':
        g.set(key, Number(value));
        break;
      case 'post':
        g.set('post', value);
        break;
      case 'fps':
        g.setFps(Number(value) === 1);
        this.$('#fe-fps').hidden = !(g.showFps && this.inRace);
        break;
      case 'volume':
        this.app.audio.setVolume(Number(value) / 100);
        try {
          localStorage.setItem('audio:volume', String(Number(value) / 100));
        } catch {
          /* private mode */
        }
        break;
      case 'mute':
        if ((Number(value) === 1) !== this.app.muted) this.app.toggleMute();
        break;
      default:
    }
    this.sounds.play('pickup_a', { gain: 0.16, rate: 1.2 });
    const keep = this._index;
    if (this._tab === 'graphics') this._fillGraphics();
    if (this._tab === 'audio') this._fillAudio();
    this._focus(keep, false);
  }

  /** ← → on a setting row: its next or previous value. */
  _adjust(dir) {
    const row = this._items()[this._index];
    if (!row) return;
    const range = row.querySelector('input[type=range]');
    if (range) {
      const v = Math.min(Number(range.max), Math.max(Number(range.min), Number(range.value) + dir * Number(range.step)));
      return this._set(range.dataset.set, v);
    }
    const buttons = [...row.querySelectorAll('[data-set]')];
    if (!buttons.length) return;
    const on = buttons.findIndex((b) => b.classList.contains('is-on'));
    const next = buttons[Math.min(buttons.length - 1, Math.max(0, (on < 0 ? 0 : on) + dir))];
    if (next && next !== buttons[on]) this._set(next.dataset.set, next.dataset.v);
  }

  // --- in a race -----------------------------------------------------------------------------------

  /** Esc in a race: the pause menu (and the world stops), or back to the race. */
  pause(on = !this.paused) {
    if (!this.inRace || !this.app.ride?.active || this.screen === 'results') return;
    if (on === this.paused) return;
    this.paused = on;
    this.app.ride.setPaused(on);
    if (on) {
      this.sounds.play('pickup_a', { gain: 0.25, rate: 0.85 });
      // in a room the race runs on: no restart, and leaving goes back to the room
      const room = !!this.app.ride?.net;
      this.$('[data-screen=pause] [data-act=restart]').hidden = room;
      this.$('[data-screen=pause] h2').textContent = room ? 'Menu' : 'Paused';
      this.$('[data-screen=pause] [data-act=leave] b').textContent = room ? 'Leave race' : 'Quit to menu';
      this._show('pause');
    } else this._hide();
  }

  /** The race is over: the standings. */
  results(r) {
    if (r.update && this.screen !== 'results') return;
    this.paused = false;
    const ev = r.event;
    const net = r.net;
    this.$('#fe-res-title').textContent = TRACK_INFO[ev.track]?.name ?? '';
    this.$('#fe-res-sub').textContent = net
      ? `${ev.kind} · with friends${net.left && !net.over ? ` · ${net.left} still racing${net.host ? ', leaving ends the race for them' : ''}` : ''}`
      : ev.kind;
    const me = r.rows.find((x) => x.isPlayer);
    this.$('#fe-res-hero').innerHTML = me.dnf
      ? `<b class="fe-place">DNF</b><span>Did not finish</span>`
      : ev.rivals
        ? `<b class="fe-place">${PLACE(me.place)}</b><span>${me.place === 1 ? 'Winner' : `of ${r.rows.length}`}</span><span class="fe-res-time">${clock(me.time)}</span>${r.recordPlace ? '<em>Best finish</em>' : ''}${r.recordTime ? '<em>Best time</em>' : ''}`
        : `<b class="fe-place">${clock(me.time)}</b><span>Best lap ${clock(me.bestLap)}</span>${r.recordTime ? '<em>Best time</em>' : ''}${r.recordLap ? '<em>Best lap</em>' : ''}`;
    const leader = r.rows[0]?.time;
    this.$('#fe-res-table').innerHTML = `
      <thead><tr><th>Pos</th><th>Driver</th><th>Car</th><th>Time</th><th>Best lap</th></tr></thead>
      <tbody>${r.rows
        .map(
          (x) => `<tr class="${x.isPlayer ? 'is-me' : ''}${x.human ? ' is-friend' : ''}"><td>${x.place}</td><td>${esc(x.name)}</td><td>${esc(x.car)}</td><td>${
            x.place === 1 || !Number.isFinite(leader) ? clock(x.time) : gap(x.time - leader)
          }${x.projected ? '<small> est.</small>' : ''}</td><td>${Number.isFinite(x.bestLap) ? clock(x.bestLap) : '<small>-</small>'}</td></tr>`,
        )
        .join('')}</tbody>`;
    if (r.update) return;
    // in a room: no racing again alone; Continue goes back to the room
    this.$('[data-screen=results] [data-act=again]').hidden = !!net;
    this.$('[data-screen=results] [data-act=continue] b').textContent = net ? 'Back to the room' : 'Continue';
    this._quietHud(true);
    this._show('results');
    this._focus(net ? 0 : 1, false);
  }

  /** The race's own read-outs step back while the standings are up. */
  _quietHud(on) {
    document.getElementById('ui').classList.toggle('is-quiet', on);
  }

  /** From the pause menu or the results: back to the floor and the main menu. */
  async leaveRace(roomGone = false) {
    this.paused = false;
    this._hide();
    this._quietHud(false);
    await this.app.leaveRace();
    this.app.netStart = null;
    this.inRace = false;
    this.root.classList.remove('is-race');
    this.$('#fe-fps').hidden = true;
    if (roomGone) return;
    // a room's race: back to the room
    this._show(this.mp.on ? 'lobby' : 'main');
  }

  /** The race is on screen (its loading done). */
  raceStarted() {
    this.$('#fe-fps').hidden = !this.app.graphics?.showFps;
  }

  // --- keys ----------------------------------------------------------------------------------------

  _bindKeys() {
    const down = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // the intro: any key skips it
      if (this.intro && !this.intro.done) {
        if (e.repeat) return;
        e.preventDefault();
        e.stopPropagation();
        this.intro.skip();
        this._introDone();
        return;
      }
      // a text field (the name, a room code, an address): the keys type
      const field = e.target?.closest?.('input[type=text]');
      if (field && this.screen) {
        e.stopPropagation();
        const c = e.code;
        if (c === 'Enter' || c === 'NumpadEnter') {
          e.preventDefault();
          this.mp.submit(field);
        } else if (c === 'Escape') {
          e.preventDefault();
          field.blur();
        } else if (c === 'ArrowDown' || c === 'ArrowUp') {
          e.preventDefault();
          field.blur();
          this._focus(this._index + (c === 'ArrowDown' ? 1 : -1));
        }
        return;
      }
      if (this.inRace && !this.screen) {
        if (e.code === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.pause(true);
        }
        return; // the race's own keys
      }
      if (!this.screen) return;
      if (e.target.closest?.('input[type=range]') && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        e.preventDefault();
      }
      const c = e.code;
      const garage = this.screen === 'garage';
      // the garage lets the engine through: E starts it, W revs it
      if (garage && (c === 'KeyE' || c === 'KeyW')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat) return;
        if (c === 'KeyE') this.app.toggleEngine();
        else this.app.setThrottle(1);
        return;
      }
      e.stopPropagation();
      if (e.repeat && !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(c)) return;
      const horizontal = this.screen === 'events' || this.screen === 'results';
      // the results' two ways on: side by side or stacked, so all four arrows move between them
      const both = this.screen === 'results';
      switch (c) {
        case 'ArrowDown':
        case 'KeyS':
          e.preventDefault();
          if (!horizontal || both) this._focus(this._index + 1);
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (!horizontal || both) this._focus(this._index - 1);
          break;
        case 'ArrowRight':
        case 'KeyD':
          e.preventDefault();
          if (horizontal) this._focus(this._index + 1);
          else if (garage) this._paint((this.app.paintIndex ?? 0) + 1);
          else if (this.screen === 'options') this._adjust(1);
          else if (this.screen === 'lobby') this.mp.adjust(1);
          break;
        case 'ArrowLeft':
        case 'KeyA':
          e.preventDefault();
          if (horizontal) this._focus(this._index - 1);
          else if (garage) this._paint((this.app.paintIndex ?? 0) - 1);
          else if (this.screen === 'options') this._adjust(-1);
          else if (this.screen === 'lobby') this.mp.adjust(-1);
          break;
        case 'Tab':
          e.preventDefault();
          if (this.screen === 'options') {
            const tabs = ['graphics', 'audio', 'controls'];
            this._setTab(tabs[(tabs.indexOf(this._tab) + (e.shiftKey ? 2 : 1)) % 3]);
            this.sounds.play('pickup_a', { gain: 0.18, rate: 1.15 });
          }
          break;
        case 'Enter':
        case 'NumpadEnter':
        case 'Space': {
          e.preventDefault();
          if (this.screen === 'title') return this._activate(this.$('.fe-press'));
          if (garage) return this._goBack();
          const it = this._items()[this._index];
          if (it && this.screen !== 'options') this._activate(it);
          break;
        }
        case 'Escape':
        case 'Backspace':
          e.preventDefault();
          this._goBack();
          break;
        default:
      }
    };
    const up = (e) => {
      if (this.screen === 'garage' && e.code === 'KeyW') {
        e.stopPropagation();
        this.app.setThrottle(0);
      }
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    // a click anywhere skips the intro too
    window.addEventListener(
      'pointerdown',
      () => {
        if (this.intro && !this.intro.done) {
          this.intro.skip();
          this._introDone();
        }
      },
      true,
    );
  }
}

export { INTRO, PRESETS };
