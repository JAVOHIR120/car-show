// The street ride's display, laid out as in the Forza Horizon games: the tachometer and the
// speed in the bottom right corner, the round map in the bottom left, skill scores (drifts) up in
// the middle, the satnav's next turn at the top, telemetry on T. Plain DOM and SVG.

const NS = 'http://www.w3.org/2000/svg';
const DIAL = { c: 130, r: 104, from: 135, sweep: 270 }; // degrees clockwise from +x; the gap is at the bottom

const pt = (deg, r) => {
  const a = (deg * Math.PI) / 180;
  return [DIAL.c + r * Math.cos(a), DIAL.c + r * Math.sin(a)];
};

function arc(fromDeg, toDeg, r) {
  const [x0, y0] = pt(fromDeg, r);
  const [x1, y1] = pt(toDeg, r);
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${toDeg - fromDeg > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

/** A turn arrow for the satnav: kind is straight | left | right | slight-left | slight-right | sharp-left | sharp-right | uturn | arrive. */
function turnIcon(kind) {
  const s = 'fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"';
  switch (kind) {
    case 'left':
      return `<path ${s} d="M34 50V30c0-4-2-6-6-6H14"/><path ${s} d="M21 16l-8 8 8 8"/>`;
    case 'right':
      return `<path ${s} d="M22 50V30c0-4 2-6 6-6h14"/><path ${s} d="M35 16l8 8-8 8"/>`;
    case 'slight-left':
      return `<path ${s} d="M34 50V34L20 20"/><path ${s} d="M18 31V18h13"/>`;
    case 'slight-right':
      return `<path ${s} d="M22 50V34l14-14"/><path ${s} d="M38 31V18H25"/>`;
    case 'sharp-left':
      return `<path ${s} d="M36 50V22L18 40"/><path ${s} d="M16 28v13h13"/>`;
    case 'sharp-right':
      return `<path ${s} d="M20 50V22l18 18"/><path ${s} d="M40 28v13H27"/>`;
    case 'uturn':
      return `<path ${s} d="M36 50V24a8 8 0 0 0-16 0v14"/><path ${s} d="M13 31l7 8 7-8"/>`;
    case 'arrive':
      return `<path ${s} d="M28 50V12"/><path fill="currentColor" d="M30 12h16l-5 6 5 6H30z"/>`;
    default:
      return `<path ${s} d="M28 50V14"/><path ${s} d="M19 23l9-9 9 9"/>`;
  }
}

export class RideHud {
  /** @param {HTMLElement} root the interface layer (#ui) */
  constructor(root) {
    const el = document.createElement('div');
    el.className = 'fh';
    el.innerHTML = `
      <div class="fh-speedo" id="fh-speedo" role="img" aria-label="Spidometr va taxometr">
        <svg class="fh-dial" id="fh-dial" viewBox="0 0 260 260" aria-hidden="true"></svg>
        <span class="fh-gear"><b id="fh-gear">N</b></span>
        <span class="fh-speed"><b id="fh-speed">0</b><i>KM/SOAT</i></span>
        <span class="fh-flags"><em id="fh-drift">DRIFT</em><em id="fh-hand">(P)</em></span>
        <button class="fh-box" id="fh-box" type="button" title="Avtomat / mexanik uzatma (E, Q)" aria-label="Uzatmalar qutisi: avtomat yoki mexanik">AT</button>
        <button class="fh-start" id="fh-start" type="button">ENTER · dvigatel</button>
      </div>
      <div class="fh-skill" id="fh-skill" aria-live="polite"><b id="fh-skill-name"></b><span id="fh-skill-pts"></span><small id="fh-skill-note"></small></div>
      <div class="fh-nav" id="fh-nav" hidden>
        <svg class="fh-nav__arrow" id="fh-nav-arrow" viewBox="0 0 56 56" aria-hidden="true"></svg>
        <div class="fh-nav__text"><b id="fh-nav-dist"></b><span id="fh-nav-street"></span></div>
        <div class="fh-nav__left" id="fh-nav-left"></div>
      </div>
      <dl class="fh-tel" id="fh-tel" hidden></dl>
      <div class="fh-race" id="fh-race" hidden>
        <div class="fh-race__lap"><span>AYLANA</span><b id="fh-lap">1/3</b></div>
        <b class="fh-race__time" id="fh-time">0:00.000</b>
        <dl class="fh-race__rows">
          <div><dt>Oxirgi</dt><dd id="fh-last">–</dd></div>
          <div><dt>Eng yaxshi</dt><dd id="fh-best">–</dd></div>
        </dl>
      </div>
      <div class="fh-banner" id="fh-banner" aria-live="assertive"><b id="fh-banner-text"></b><span id="fh-banner-sub"></span></div>`;
    root.append(el);
    const $ = (id) => el.querySelector(`#${id}`);
    this.el = el;
    this.dom = {
      speedo: $('fh-speedo'),
      dial: $('fh-dial'),
      gear: $('fh-gear'),
      box: $('fh-box'),
      speed: $('fh-speed'),
      drift: $('fh-drift'),
      hand: $('fh-hand'),
      start: $('fh-start'),
      skill: $('fh-skill'),
      skillName: $('fh-skill-name'),
      skillPts: $('fh-skill-pts'),
      skillNote: $('fh-skill-note'),
      nav: $('fh-nav'),
      navArrow: $('fh-nav-arrow'),
      navDist: $('fh-nav-dist'),
      navStreet: $('fh-nav-street'),
      navLeft: $('fh-nav-left'),
      tel: $('fh-tel'),
      race: $('fh-race'),
      lap: $('fh-lap'),
      time: $('fh-time'),
      last: $('fh-last'),
      best: $('fh-best'),
      banner: $('fh-banner'),
      bannerText: $('fh-banner-text'),
      bannerSub: $('fh-banner-sub'),
    };
    this._last = {};
    this._redline = 0;
    this._max = 0;
    this._navKind = '';
    this.onStart = null;
    this.onBox = null;
    this.dom.start.addEventListener('click', () => this.onStart?.());
    this.dom.box.addEventListener('click', () => this.onBox?.());
  }

  /** Draw the dial for a car: thousands round the arc, the red band from the redline. */
  setTach(redline) {
    if (redline === this._redline) return;
    this._redline = redline;
    const max = (this._max = Math.ceil((redline + 400) / 1000) * 1000);
    const svg = this.dom.dial;
    svg.innerHTML = '';
    const add = (tag, attrs, parent = svg) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      parent.append(n);
      return n;
    };
    const deg = (rpm) => DIAL.from + (DIAL.sweep * rpm) / max;
    add('circle', { cx: DIAL.c, cy: DIAL.c, r: DIAL.r + 18, class: 'fh-dial__face' });
    add('path', { d: arc(DIAL.from, DIAL.from + DIAL.sweep, DIAL.r), class: 'fh-dial__track' });
    add('path', { d: arc(deg(redline), DIAL.from + DIAL.sweep, DIAL.r), class: 'fh-dial__red' });
    this._fill = add('path', { d: arc(DIAL.from, DIAL.from + DIAL.sweep, DIAL.r), class: 'fh-dial__fill', pathLength: 1000, 'stroke-dasharray': '0 1000' });
    for (let rpm = 0; rpm <= max; rpm += 250) {
      const major = rpm % 1000 === 0;
      const half = rpm % 500 === 0;
      const d = deg(rpm);
      const [x0, y0] = pt(d, DIAL.r - (major ? 16 : half ? 11 : 7));
      const [x1, y1] = pt(d, DIAL.r - 2);
      add('line', { x1: x0.toFixed(2), y1: y0.toFixed(2), x2: x1.toFixed(2), y2: y1.toFixed(2), class: `fh-dial__tick${major ? ' is-major' : ''}${rpm >= redline ? ' is-red' : ''}` });
      if (major) {
        const [tx, ty] = pt(d, DIAL.r - 30);
        const t = add('text', { x: tx.toFixed(2), y: (ty + 6).toFixed(2), class: `fh-dial__num${rpm >= redline ? ' is-red' : ''}` });
        t.textContent = String(rpm / 1000);
      }
    }
    this._needle = add('g', { class: 'fh-dial__needle' });
    add('path', { d: `M${DIAL.c + 34} ${DIAL.c - 2}L${DIAL.c + DIAL.r - 4} ${DIAL.c - 0.8}L${DIAL.c + DIAL.r - 4} ${DIAL.c + 0.8}L${DIAL.c + 34} ${DIAL.c + 2}Z` }, this._needle);
    this._last = {};
  }

  _set(key, value, fn) {
    if (this._last[key] === value) return;
    this._last[key] = value;
    fn(value);
  }

  /**
   * Every frame. Touches the DOM only when something changed.
   * @param {{rpm:number, kmh:number, gear:string|number, manual:boolean, drift:boolean,
   *         handbrake:boolean, state:string, shifting:boolean, limiter:boolean}} s
   */
  update(s) {
    const max = this._max || 8000;
    const f = Math.min(1, Math.max(0, s.rpm / max));
    this._set('fill', Math.round(f * 1000), (v) => this._fill?.setAttribute('stroke-dasharray', `${v} 1000`));
    this._set('needle', Math.round(f * 2700), (v) => {
      if (this._needle) this._needle.style.transform = `rotate(${(DIAL.from + (DIAL.sweep * v) / 2700).toFixed(2)}deg)`;
    });
    this._set('hot', s.state === 'running' && s.rpm > this._redline * 0.94, (v) => this.dom.speedo.classList.toggle('is-hot', v));
    this._set('limit', !!s.limiter, (v) => this.dom.speedo.classList.toggle('is-limit', v));
    this._set('gear', s.gear === 0 ? 'N' : String(s.gear), (v) => (this.dom.gear.textContent = v));
    this._set('shift', !!s.shifting, (v) => this.dom.gear.classList.toggle('is-shifting', v));
    this._set('box', s.manual ? 'MT' : 'AT', (v) => (this.dom.box.textContent = v));
    this._set('speed', String(Math.round(s.kmh)), (v) => (this.dom.speed.textContent = v));
    this._set('drift', !!s.drift, (v) => this.dom.drift.classList.toggle('is-on', v));
    this._set('hand', !!s.handbrake, (v) => this.dom.hand.classList.toggle('is-on', v));
    this._set('off', s.state === 'off', (v) => this.dom.speedo.classList.toggle('is-off', v));
  }

  /**
   * A skill: its name, its points so far, a note under them; state 'live' (still going),
   * 'banked' (scored) or 'lost' (crashed out), or null to clear.
   */
  skill(state, name = '', points = 0, note = '') {
    const d = this.dom;
    clearTimeout(this._skillTimer);
    if (!state) {
      d.skill.className = 'fh-skill';
      return;
    }
    d.skillName.textContent = name;
    d.skillPts.textContent = state === 'lost' ? '0' : points.toLocaleString('ru-RU');
    d.skillNote.textContent = note;
    d.skill.className = `fh-skill is-on is-${state}`;
    if (state !== 'live') this._skillTimer = setTimeout(() => (d.skill.className = 'fh-skill'), state === 'lost' ? 1600 : 2400);
  }

  /** The satnav's next instruction; null hides it. */
  nav(next) {
    const d = this.dom;
    if (!next) {
      d.nav.hidden = true;
      this._navKind = '';
      return;
    }
    d.nav.hidden = false;
    if (next.kind !== this._navKind) {
      this._navKind = next.kind;
      d.navArrow.innerHTML = turnIcon(next.kind);
    }
    this._set('navDist', next.distance, (v) => (d.navDist.textContent = v));
    this._set('navStreet', next.street ?? '', (v) => (d.navStreet.textContent = v));
    this._set('navLeft', next.left ?? '', (v) => (d.navLeft.textContent = v));
  }

  /** The race panel: lap, this lap's time, the last and the best (or null to hide). */
  race(r) {
    const d = this.dom;
    if (!r) {
      d.race.hidden = true;
      return;
    }
    d.race.hidden = false;
    this._set('lap', `${r.lap}/${r.laps}`, (v) => (d.lap.textContent = v));
    this._set('time', r.time, (v) => (d.time.textContent = v));
    this._set('last', r.last, (v) => (d.last.textContent = v));
    this._set('best', r.best, (v) => (d.best.textContent = v));
  }

  /**
   * A big message in the middle (the start, a lap, the finish, the wrong way) for `ms`; kind
   * '' | 'best' | 'warn' | 'finish' colours it; null clears it.
   */
  banner(text, ms = 1800, kind = '', sub = '') {
    const d = this.dom;
    clearTimeout(this._bannerTimer);
    if (!text) {
      d.banner.className = 'fh-banner';
      return;
    }
    d.bannerText.textContent = text;
    d.bannerSub.textContent = sub;
    d.banner.className = `fh-banner is-on${kind ? ` is-${kind}` : ''}`;
    this._bannerTimer = setTimeout(() => (d.banner.className = 'fh-banner'), ms);
  }

  /** Telemetry rows [[label, value], ...], or null to hide. */
  telemetry(rows) {
    const t = this.dom.tel;
    if (!rows) {
      t.hidden = true;
      this._telKey = '';
      return;
    }
    t.hidden = false;
    const key = rows.map((r) => r[0]).join('|');
    if (key !== this._telKey) {
      this._telKey = key;
      t.innerHTML = rows.map(([k]) => `<div><dt>${k}</dt><dd></dd></div>`).join('');
      this._telCells = [...t.querySelectorAll('dd')];
    }
    rows.forEach((r, i) => {
      if (this._telCells[i].textContent !== r[1]) this._telCells[i].textContent = r[1];
    });
  }
}

export { turnIcon };
