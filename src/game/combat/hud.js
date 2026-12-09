// The fight on the screen: the two weapons held (icons from game-icons.net, CC BY 3.0), the car's
// health, the place in the race, a warning when a rocket is chasing the player, and a short feed of
// who hit whom.
import { assetUrl } from '../../assetUrl.js';
import { ARSENAL } from './weapons.js';

const ICON = { lochin: 'lochin', chaqmoq: 'chaqmoq', tolqin: 'tolqin', tuzoq: 'tuzoq', shamol: 'shamol', qalqon: 'qalqon', tamir: 'tamir', kozgu: 'kozgu' };

export class CombatHud {
  constructor(root) {
    const el = document.createElement('div');
    el.className = 'cb';
    el.innerHTML = `
      <div class="cb-pos" aria-live="polite"><b>1</b><span>/8</span><small>POS</small></div>
      <div class="cb-warn" hidden><i></i><b>${ARSENAL.lochin.name} INCOMING</b><span></span></div>
      <div class="cb-arsenal">
        <div class="cb-slot cb-slot--main"><div class="cb-icon"></div><b></b><small>X · forward &nbsp; Z · back</small></div>
        <div class="cb-slot cb-slot--next"><div class="cb-icon"></div><b></b><small>V · swap</small></div>
        <div class="cb-health"><i></i><span>100</span></div>
      </div>
      <div class="cb-marker" hidden></div>
      <ol class="cb-feed"></ol>`;
    root.appendChild(el);
    this.el = el;
    this.dom = {
      pos: el.querySelector('.cb-pos b'),
      of: el.querySelector('.cb-pos span'),
      warn: el.querySelector('.cb-warn'),
      warnName: el.querySelector('.cb-warn b'),
      warnDist: el.querySelector('.cb-warn span'),
      slots: [...el.querySelectorAll('.cb-slot')].map((s) => ({ el: s, icon: s.querySelector('.cb-icon'), name: s.querySelector('b') })),
      health: el.querySelector('.cb-health i'),
      healthText: el.querySelector('.cb-health span'),
      healthBox: el.querySelector('.cb-health'),
      marker: el.querySelector('.cb-marker'),
      feed: el.querySelector('.cb-feed'),
    };
    this._was = {};
  }

  _set(key, value, fn) {
    if (this._was[key] === value) return;
    this._was[key] = value;
    fn(value);
  }

  show(on) {
    this.el.hidden = !on;
  }

  /** What this race has: without weapons the slots go (the health stays), alone the place goes. */
  rules({ rivals, weapons }) {
    this.el.classList.toggle('is-unarmed', !weapons);
    this.el.classList.toggle('is-solo', !rivals);
    // the key list under the car leaves out the weapon keys too
    this.el.parentElement?.classList.toggle('is-unarmed', !weapons);
  }

  /** The two weapons held (ids or null). */
  weapons(list) {
    list.forEach((id, i) => {
      const s = this.dom.slots[i];
      this._set(`w${i}`, id ?? '', (v) => {
        s.el.classList.toggle('is-empty', !v);
        s.el.style.setProperty('--cb-c', v ? ARSENAL[v].color : 'transparent');
        s.icon.style.backgroundImage = v ? `url("${assetUrl(`game/icons/${ICON[v]}.svg`)}")` : 'none';
        s.name.textContent = v ? ARSENAL[v].name : 'EMPTY';
        if (v && i === 0) {
          s.el.classList.remove('is-new');
          void s.el.offsetWidth;
          s.el.classList.add('is-new');
        }
      });
    });
  }

  health(h, shield, mirror) {
    const v = Math.max(0, Math.round(h));
    this._set('h', v, (x) => {
      this.dom.health.style.width = `${x}%`;
      this.dom.healthText.textContent = String(x);
      this.dom.healthBox.classList.toggle('is-low', x < 35);
    });
    this._set('guard', shield > 0 ? 'shield' : mirror > 0 ? 'mirror' : '', (g) => {
      this.dom.healthBox.dataset.guard = g;
    });
  }

  /** The car was hit: the bar flashes. */
  hurt() {
    const b = this.dom.healthBox;
    b.classList.remove('is-hurt');
    void b.offsetWidth;
    b.classList.add('is-hurt');
  }

  position(p, n) {
    this._set('pos', `${p}/${n}`, () => {
      this.dom.pos.textContent = String(p);
      this.dom.of.textContent = `/${n}`;
    });
  }

  /** A rocket after the player: its distance, or null when there is none. */
  warning(d) {
    const on = d !== null && d !== undefined;
    this._set('warn', on, (x) => (this.dom.warn.hidden = !x));
    if (on) this.dom.warnDist.textContent = `${Math.round(d)} m`;
  }

  /** A hit the player landed: the damage in the middle of the screen. */
  marker(text, colour) {
    const m = this.dom.marker;
    m.textContent = text;
    m.style.color = colour;
    m.hidden = false;
    m.classList.remove('is-on');
    void m.offsetWidth;
    m.classList.add('is-on');
    clearTimeout(this._markerT);
    this._markerT = setTimeout(() => (m.hidden = true), 900);
  }

  /** One line in the feed; the oldest go after five. */
  feed(html) {
    const li = document.createElement('li');
    li.innerHTML = html;
    this.dom.feed.prepend(li);
    while (this.dom.feed.children.length > 5) this.dom.feed.lastChild.remove();
    setTimeout(() => li.classList.add('is-old'), 4200);
    setTimeout(() => li.remove(), 5200);
  }

  dispose() {
    clearTimeout(this._markerT);
    this.el.remove();
  }
}
