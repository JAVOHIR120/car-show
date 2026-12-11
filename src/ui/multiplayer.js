// The room of friends in the menus. The way in: a name, then a room opened or joined, over the
// internet by a code or on this network (Wi-Fi or cable) by its address. The lobby: who is in it
// with which car and paint, ready or not, the host's event, laps and AI, the start.
//
// The front end (frontend.js) owns the screens, the focus and the keys; this fills the two
// screens, answers their buttons and follows the room (src/net/session.js).
import { Session, savedName, saveName, meFrom, MAX_DRIVERS } from '../net/session.js';
import { cleanCode, showCode, lanAvailable, lanAddress } from '../net/transport.js';
import { eventById } from '../game/events.js';
import { carById } from '../cars.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const EVENTS = [
  ['port-combat', 'Combat'],
  ['port-pure', 'Pure race'],
];
const LAPS = [1, 2, 3, 4, 5];
const AT = { garage: 'In the garage', loading: 'Loading', race: 'Racing', results: 'Results' };

export class Multiplayer {
  /** The two screens, written into the front end's own markup. */
  static markup(lan) {
    const field = (id, ph, max) => `<input id="${id}" type="text" maxlength="${max}" placeholder="${ph}" spellcheck="false" autocomplete="off" autocapitalize="characters">`;
    return `
      <section class="fe-screen fe-mp" data-screen="online" hidden>
        <header class="fe-head"><i>MULTIPLAYER</i><h2>Race your friends</h2><p>Up to eight drivers on one grid. Empty places can be filled with AI.</p></header>
        <div class="fe-mp__body">
          <nav class="fe-list fe-mp__list" aria-label="Multiplayer">
            <div class="fe-item fe-mp__entry" data-mp="name" role="button" tabindex="-1"><i>ID</i><b>Your name</b><span class="fe-mp__field">${field('fe-mp-name', 'DRIVER', 14)}</span></div>
            <button type="button" class="fe-item" data-mp="host-online"><i>01</i><b>Host online</b><small>Over the internet. Your friends type the room code.</small></button>
            <div class="fe-item fe-mp__entry" data-mp="join-online" role="button" tabindex="-1"><i>02</i><b>Join with a code</b><span class="fe-mp__field">${field('fe-mp-code', 'K7Q·X2M', 9)}<button type="button" class="fe-mp__go" data-mp="join-online-go">Join</button></span></div>
            ${
              lan
                ? `<button type="button" class="fe-item" data-mp="host-lan"><i>03</i><b>Host on this network</b><small>Same Wi-Fi or cable. No internet needed.</small></button>
            <div class="fe-item fe-mp__entry" data-mp="join-lan" role="button" tabindex="-1"><i>04</i><b>Join by address</b><span class="fe-mp__field">${field('fe-mp-addr', '192.168.1.20', 40)}<button type="button" class="fe-mp__go" data-mp="join-lan-go">Join</button></span></div>`
                : ''
            }
          </nav>
          ${
            lan
              ? `<aside class="fe-mp__side">
            <h3>Rooms on this network</h3>
            <div class="fe-mp__rooms" id="fe-mp-rooms"></div>
          </aside>`
              : ''
          }
        </div>
        <p class="fe-mp__status" id="fe-mp-status" role="status" aria-live="polite"></p>
      </section>

      <section class="fe-screen fe-mp fe-lobby" data-screen="lobby" hidden>
        <header class="fe-head"><i id="fe-lb-kind">ROOM</i><h2 id="fe-lb-code"></h2><p id="fe-lb-sub"></p></header>
        <div class="fe-lobby__body">
          <div class="fe-lobby__drivers">
            <div class="fe-lobby__title"><span>Drivers</span><b id="fe-lb-count"></b></div>
            <ol class="fe-lobby__list" id="fe-lb-list"></ol>
          </div>
          <div class="fe-lobby__side">
            <div class="fe-lobby__set" id="fe-lb-set"></div>
            <nav class="fe-list fe-list--compact fe-lobby__acts" id="fe-lb-acts"></nav>
          </div>
        </div>
        <p class="fe-mp__status" id="fe-lb-status" role="status" aria-live="polite"></p>
      </section>`;
  }

  /** @param {import('./frontend.js').FrontEnd} fe */
  constructor(fe) {
    this.fe = fe;
    this.app = fe.app;
    this.session = null;
    this.busy = false;
    this.rooms = [];
    this._offs = [];
    this._leaveAt = 0;
    this._setKey = '';
    this._actKey = '';
    const $ = fe.$;
    // a click on a row with a field types into the field
    for (const el of fe.root.querySelectorAll('.fe-mp__entry')) {
      el.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        el.querySelector('input')?.focus();
      });
    }
    const name = $('#fe-mp-name');
    name.addEventListener('change', () => (name.value = saveName(name.value) || name.value));
    const code = $('#fe-mp-code');
    code.addEventListener('input', () => {
      // as the code is shown: three, a dot, three
      const raw = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
      const shown = raw.length > 3 ? `${raw.slice(0, 3)}·${raw.slice(3)}` : raw;
      if (shown !== code.value) code.value = shown;
    });
  }

  get on() {
    return !!this.session;
  }

  // --- what the front end asks -------------------------------------------------------------------

  items(name) {
    const s = this.fe.screens[name];
    if (name === 'online') return [...s.querySelectorAll('.fe-mp__list .fe-item, .fe-mp__room')];
    if (name === 'lobby') {
      const rows = this.session?.isHost ? [...s.querySelectorAll('#fe-lb-set .fe-row')] : [];
      return [...rows, ...s.querySelectorAll('#fe-lb-acts .fe-item')];
    }
    return [];
  }

  hints(name) {
    if (name === 'online') return '<kbd>↑</kbd><kbd>↓</kbd> Select <kbd>Enter</kbd> Confirm or type <kbd>Esc</kbd> Back';
    if (name === 'lobby') {
      return this.session?.isHost
        ? '<kbd>↑</kbd><kbd>↓</kbd> Select <kbd>←</kbd><kbd>→</kbd> Change <kbd>Enter</kbd> Confirm <kbd>Esc</kbd> Leave the room'
        : '<kbd>↑</kbd><kbd>↓</kbd> Select <kbd>Enter</kbd> Confirm <kbd>Esc</kbd> Leave the room';
    }
    return '';
  }

  fill(name) {
    if (name === 'online') {
      const n = this.fe.$('#fe-mp-name');
      if (!n.value) n.value = savedName();
      this._scan(true);
      return;
    }
    if (name === 'lobby') {
      this._scan(false);
      const s = this.session;
      if (!s) return;
      // back from the garage: the car and paint picked there go to the room
      const me = meFrom(this.app, this._name());
      const p = s.player(s.me);
      if (p && (p.car !== me.car || p.paint !== me.paint)) s.pick(me);
      s.at('lobby');
      this._leaveAt = 0;
      this._setKey = this._actKey = '';
      this._render();
    }
  }

  /** The front end is leaving a screen. */
  left(name) {
    if (name === 'online') this._scan(false);
  }

  activate(b) {
    const act = b.dataset.mp;
    const $ = this.fe.$;
    switch (act) {
      case 'name':
        return $('#fe-mp-name').focus();
      case 'join-online':
        return $('#fe-mp-code').focus();
      case 'join-lan':
        return $('#fe-mp-addr').focus();
      case 'host-online':
        return this.host('online');
      case 'host-lan':
        return this.host('lan');
      case 'join-online-go':
        return this.submit($('#fe-mp-code'));
      case 'join-lan-go':
        return this.submit($('#fe-mp-addr'));
      case 'lan-room':
        return this.join('lan', { host: b.dataset.host, port: Number(b.dataset.port) });
      case 'start':
        return this._start();
      case 'ready':
        this.session?.setReady(!this.session.player(this.session.me)?.ready);
        return this._render();
      case 'garage':
        this.session?.at('garage');
        return this.fe._show('garage', { push: true });
      case 'copy':
        return this._copy();
      case 'leave':
        return this.leave();
      default:
    }
    // the host's settings
    if (b.dataset.mpset) this._setting(b.dataset.mpset, b.dataset.v);
  }

  /** Enter in a text field. */
  submit(field) {
    const fe = this.fe;
    if (field.id === 'fe-mp-name') {
      field.value = saveName(field.value) || savedName();
      field.blur();
      return fe._focus(fe._index + 1);
    }
    if (field.id === 'fe-mp-code') {
      const code = cleanCode(field.value);
      if (!code) return this._status('A room code has six letters and digits, like K7Q·X2M.', 'err');
      field.blur();
      return this.join('online', code);
    }
    if (field.id === 'fe-mp-addr') {
      const a = lanAddress(field.value);
      if (!a) return this._status('Type the address the host sees in the room, like 192.168.1.20.', 'err');
      field.blur();
      return this.join('lan', a);
    }
  }

  /** ← → on a setting of the lobby (the host's). */
  adjust(dir) {
    const fe = this.fe;
    const row = fe._items()[fe._index];
    const buttons = row ? [...row.querySelectorAll('[data-mpset]')] : [];
    if (!buttons.length) return;
    const on = Math.max(0, buttons.findIndex((b) => b.classList.contains('is-on')));
    const next = buttons[Math.min(buttons.length - 1, Math.max(0, on + dir))];
    if (next !== buttons[on]) this._setting(next.dataset.mpset, next.dataset.v);
  }

  /** Esc in the lobby: twice to leave (the room closes for everyone if this is the host). */
  back() {
    const now = performance.now();
    if (now - this._leaveAt < 2500) return this.leave();
    this._leaveAt = now;
    this._status(this.session?.isHost ? 'Press Esc again to close the room for everyone.' : 'Press Esc again to leave the room.', 'warn');
  }

  // --- in and out of a room ----------------------------------------------------------------------

  async host(mode) {
    if (this.busy || this.session) return;
    this.busy = true;
    this._status(mode === 'lan' ? 'Opening a room on this network…' : 'Opening a room…', 'busy');
    try {
      this._use(await Session.host(mode, meFrom(this.app, this._name())));
      this._status('');
      this.fe._show('lobby');
    } catch (err) {
      console.warn('[net] host', err);
      this._status(err?.message || 'The room could not be opened.', 'err');
    } finally {
      this.busy = false;
    }
  }

  async join(mode, target) {
    if (this.busy || this.session) return;
    this.busy = true;
    this._status(mode === 'lan' ? 'Joining the room…' : `Looking for room ${showCode(target)}…`, 'busy');
    try {
      this._use(await Session.join(mode, target, meFrom(this.app, this._name())));
      this._status('');
      this.fe._show('lobby');
    } catch (err) {
      console.warn('[net] join', err);
      this._status(err?.message || 'Could not join the room.', 'err');
    } finally {
      this.busy = false;
    }
  }

  _use(s) {
    this.session = s;
    this._offs = [
      s.on('room', () => this._roomChanged()),
      s.on('start', (msg) => this._race(msg)),
      s.on('closed', (why) => this._closed(why)),
      s.on('notice', (text) => this.notice(text)),
    ];
  }

  /** Leaves the room (from the lobby). */
  leave() {
    const s = this.session;
    if (!s) return;
    this._drop();
    s.leave();
    this.fe.sounds.play('pickup_a', { gain: 0.22, rate: 0.8 });
    this.fe._show('online');
    this._status(s.isHost ? 'The room is closed.' : 'You left the room.');
  }

  _drop() {
    for (const off of this._offs) off();
    this._offs = [];
    this.session = null;
    this.app.netStart = null;
  }

  /** The room went (the host closed it, the connection dropped). */
  async _closed(why) {
    if (!this.session) return;
    this._drop();
    const fe = this.fe;
    if (fe.inRace) await fe.leaveRace(true);
    if (fe.screen === 'garage') this.app.setThrottle(0);
    fe._show('online');
    this._status(why || 'The room is gone.', 'err');
  }

  /** A line for the screen: a friend came or went, the connection wobbled. */
  notice(text) {
    if (!text) return;
    if (this.fe.inRace && !this.fe.screen) this.app.hud.toast(text);
    else if (this.fe.screen === 'lobby') this._status(text);
  }

  // --- the race ----------------------------------------------------------------------------------

  _start() {
    const s = this.session;
    if (!s?.isHost || s.state === 'race') return;
    this.fe.sounds.play('metal_big', { gain: 0.45 });
    s.start();
  }

  /** The host started a race: onto the track (or, already on it, onto the grid again). */
  async _race(msg) {
    const s = this.session;
    const fe = this.fe;
    const app = this.app;
    if (!s) return;
    const ev = eventById(msg.ev);
    app.netStart = { session: s, start: msg };
    app.event = ev;
    if (fe.screen === 'garage') app.setThrottle(0);
    if (app.ride?.active && fe.inRace) {
      // on the track already (the last race's standings): the next one in place
      app.ride.event = ev;
      fe._hide();
      fe._quietHud(false);
      fe.paused = false;
      s.at('race');
      app.ride.restart();
      if (app.sim?.state === 'off') app.toggleEngine();
      return;
    }
    s.at('loading');
    fe._hide();
    fe._attract(false);
    fe.inRace = true;
    fe.root.classList.add('is-race');
    await app.startRace(ev);
    if (app.ride?.active) {
      s.at('race');
      return;
    }
    // it did not load: back to the room
    fe.inRace = false;
    fe.root.classList.remove('is-race');
    app.netStart = null;
    if (this.session) {
      fe._show('lobby');
      s.at('lobby');
      this._status('The track could not be loaded. Try again.', 'err');
    }
  }

  // --- the lobby ---------------------------------------------------------------------------------

  _roomChanged() {
    if (this.fe.screen === 'lobby') this._render();
  }

  _render() {
    const s = this.session;
    const fe = this.fe;
    if (!s) return;
    const $ = fe.$;
    const online = s.mode === 'online';
    $('#fe-lb-kind').textContent = online ? 'ONLINE ROOM · CODE' : 'ROOM ON THIS NETWORK · ADDRESS';
    $('#fe-lb-code').textContent = s.label || '…';
    $('#fe-lb-sub').textContent = online
      ? 'Your friends open Multiplayer, pick Join with a code and type it.'
      : s.isHost
        ? 'Friends on the same network see this room in their list, or type the address.'
        : 'Connected over this network.';
    // the drivers
    const players = s.list();
    const set = s.settings;
    const ai = set.ai ? Math.max(0, MAX_DRIVERS - players.length) : 0;
    $('#fe-lb-count').textContent = `${players.length}/${MAX_DRIVERS}`;
    $('#fe-lb-list').innerHTML =
      players
        .map((p) => {
          const car = carById(p.car);
          const status = p.host ? ['Host', 'is-host'] : AT[p.at] ? [AT[p.at], 'is-away'] : p.ready ? ['Ready', 'is-ready'] : ['Not ready', ''];
          const ping = p.id === s.me && s.isHost ? '' : Number.isFinite(p.ping) ? `${p.ping} ms` : '';
          return `<li class="${p.id === s.me ? 'is-me' : ''}"><b class="fe-lobby__paint" style="--c:${esc(p.paint)}"></b><span class="fe-lobby__name">${esc(p.name)}${p.id === s.me ? '<em>You</em>' : ''}</span><span class="fe-lobby__car">${esc(car.make)} ${esc(car.name)}</span><span class="fe-lobby__state ${status[1]}">${esc(status[0])}</span><span class="fe-lobby__ping">${ping}</span></li>`;
        })
        .join('') + (ai ? `<li class="fe-lobby__ai"><b class="fe-lobby__paint"></b><span class="fe-lobby__name">+ ${ai} AI driver${ai > 1 ? 's' : ''}</span></li>` : '');
    // the settings (only when they change: the focus stays where it is)
    const setKey = JSON.stringify([set, s.isHost]);
    if (setKey !== this._setKey) {
      this._setKey = setKey;
      const seg = (key, options, value) =>
        `<span class="fe-seg">${options.map(([v, t]) => `<button type="button" data-mpset="${key}" data-v="${v}" class="${String(value) === String(v) ? 'is-on' : ''}"${s.isHost ? '' : ' disabled'}>${esc(t)}</button>`).join('')}</span>`;
      const row = (key, label, html, hint) => `<div class="fe-row" data-key="${key}"><span class="fe-row__label">${esc(label)}${hint ? `<small>${esc(hint)}</small>` : ''}</span><span class="fe-row__value">${html}</span></div>`;
      $('#fe-lb-set').innerHTML = [
        row('event', 'Event', seg('event', EVENTS, set.event), set.event === 'port-pure' ? 'No weapons, just the line' : 'Weapons on, every pod live'),
        row('laps', 'Laps', seg('laps', LAPS.map((n) => [n, String(n)]), set.laps)),
        row('ai', 'AI drivers', seg('ai', [[1, 'On'], [0, 'Off']], set.ai ? 1 : 0), 'Fill the empty places on the grid'),
        s.isHost ? '' : '<p class="fe-note">The host picks the event.</p>',
      ].join('');
      fe.$('#fe-lb-set').classList.toggle('is-guest', !s.isHost);
      this._refocus();
    }
    // the actions
    const me = s.player(s.me);
    const waiting = players.filter((p) => !p.host && !p.ready).length;
    const acts = s.isHost
      ? [['start', waiting ? `Start anyway` : 'Start race', waiting ? `${waiting} not ready yet` : players.length > 1 ? 'Everyone is ready' : 'Alone with the AI until a friend joins']]
      : [['ready', me?.ready ? 'Not ready' : 'Ready', s.state === 'race' ? 'A race is on. You join the next one.' : me?.ready ? 'Waiting for the host to start' : 'Tell the host you are set']];
    acts.push(['garage', 'Garage', 'Change your car or its paint'], ['copy', online ? 'Copy code' : 'Copy address', online ? 'To send it to a friend' : 'For a friend who does not see the room'], ['leave', s.isHost ? 'Close room' : 'Leave room', s.isHost ? 'Everyone goes back to the menu' : 'Back to the multiplayer menu']);
    const actKey = JSON.stringify(acts);
    if (actKey !== this._actKey) {
      this._actKey = actKey;
      $('#fe-lb-acts').innerHTML = acts.map(([a, t, sub]) => `<button type="button" class="fe-item" data-mp="${a}"><b>${esc(t)}</b><small>${esc(sub)}</small></button>`).join('');
      this._refocus();
    }
  }

  _refocus() {
    const fe = this.fe;
    if (fe.screen !== 'lobby') return;
    fe._focus(Math.min(fe._index ?? 0, fe._items().length - 1), false);
  }

  _setting(key, v) {
    const s = this.session;
    if (!s?.isHost) return;
    if (key === 'event') s.set({ event: v });
    if (key === 'laps') s.set({ laps: Number(v) });
    if (key === 'ai') s.set({ ai: Number(v) === 1 });
    this.fe.sounds.play('pickup_a', { gain: 0.16, rate: 1.2 });
    this._render();
  }

  async _copy() {
    const text = this.session?.label?.replace('·', '');
    if (!text) return;
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // the page's own copy, where the clipboard API is refused
      const t = document.createElement('textarea');
      t.value = text;
      t.style.cssText = 'position:fixed;opacity:0';
      document.body.append(t);
      t.select();
      ok = document.execCommand('copy');
      t.remove();
    }
    this._status(ok ? `Copied ${text}` : `Copy did not work: the ${this.session.mode === 'online' ? 'code' : 'address'} is ${text}`);
  }

  // --- the way in --------------------------------------------------------------------------------

  _name() {
    const el = this.fe.$('#fe-mp-name');
    const n = saveName(el?.value ?? '') || savedName();
    if (el) el.value = n;
    return n;
  }

  /** The rooms on this network, heard while the multiplayer screen is up. */
  _scan(on) {
    const lan = window.carshowLan;
    if (!lan || !lanAvailable()) return;
    if (on && !this._unrooms) {
      this.rooms = [];
      this._rooms();
      this._unrooms = lan.onRooms((rooms) => {
        this.rooms = rooms ?? [];
        this._rooms();
      });
      lan.scan(true).catch?.(() => {});
    } else if (!on && this._unrooms) {
      this._unrooms();
      this._unrooms = null;
      lan.scan(false).catch?.(() => {});
    }
  }

  _rooms() {
    const box = this.fe.$('#fe-mp-rooms');
    if (!box) return;
    const keep = this.fe._items()[this.fe._index];
    box.innerHTML = this.rooms.length
      ? this.rooms
          .map(
            (r) =>
              `<button type="button" class="fe-mp__room" data-mp="lan-room" data-host="${esc(r.address)}" data-port="${Number(r.port)}"><b>${esc(r.name)}</b><small>${esc(r.address)}${Number(r.port) !== 47800 ? `:${Number(r.port)}` : ''} · ${Number(r.players)}/${Number(r.max)}${r.state === 'race' ? ' · racing now' : ''}</small></button>`,
          )
          .join('')
      : '<p class="fe-mp__empty">Looking for rooms… A friend picks Host on this network, and the room shows up here.</p>';
    if (this.fe.screen === 'online') {
      const items = this.fe._items();
      const k = keep ? items.indexOf(keep) : -1;
      this.fe._focus(k >= 0 ? k : Math.min(this.fe._index ?? 0, items.length - 1), false);
    }
  }

  _status(text, kind = '') {
    const id = this.fe.screen === 'lobby' ? '#fe-lb-status' : '#fe-mp-status';
    for (const sel of ['#fe-mp-status', '#fe-lb-status']) {
      const el = this.fe.$(sel);
      if (!el) continue;
      el.textContent = sel === id ? text : '';
      el.className = `fe-mp__status${sel === id && kind ? ` is-${kind}` : ''}`;
    }
    clearTimeout(this._statusTimer);
    if (text && kind !== 'busy' && kind !== 'err') this._statusTimer = setTimeout(() => this._status(''), 4000);
  }
}
