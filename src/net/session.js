// A room of friends: who is in it with which car, ready or not, the event the host has picked; a
// clock all the games share (the host's); the start of a race and the messages of the race. The
// host's game is the room; guests talk to it alone and it passes on what one guest says to the
// others, writing in who said it (a guest cannot speak for another car).
//
// Events (session.on): 'room' the lobby changed · 'start' (msg) a race begins · 'race' (msg) a
// message for the race on the track · 'closed' (why) the room is gone · 'notice' (text) a line
// for the screen (a friend came or went, the matchmaking server dropped).
import { OnlineHost, OnlineGuest, LanHost, LanGuest, NetError, showCode } from './transport.js';
import { CARS } from '../cars.js';

export const PROTO = 1;
export const MAX_DRIVERS = 8;
// the race's messages a guest may send, passed on to everyone else
const RELAY = new Set(['fire', 'x', 'm', 'p', 'h', 'k', 'r', 'f', 'loaded', 'quit']);
const SILENCE = 10000; // ms without a word: the other side is gone
const NAME_MAX = 14;

const clean = (s) =>
  String(s ?? '')
    .replace(/[<>&"]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, NAME_MAX)
    .toUpperCase();

/** The driver's name, kept between visits. */
export function savedName() {
  try {
    const n = clean(localStorage.getItem('net:name'));
    if (n) return n;
  } catch {
    /* private mode */
  }
  return `DRIVER ${10 + Math.floor(Math.random() * 90)}`;
}

export function saveName(name) {
  const n = clean(name);
  try {
    if (n) localStorage.setItem('net:name', n);
  } catch {
    /* private mode */
  }
  return n;
}

/** What this game brings to a room: the name, the car and its paint. */
export function meFrom(app, name) {
  const c = app.config ?? CARS[0];
  const p = c.paint.options[app.paintIndex ?? 0] ?? c.paint.options[0];
  return { name: clean(name) || savedName(), car: c.id, paint: p.hex, paintName: p.name };
}

export class Session {
  /**
   * @param {'host'|'guest'} role
   * @param {'online'|'lan'} mode
   */
  constructor(role, mode, link) {
    this.role = role;
    this.mode = mode;
    this.link = link;
    this.code = link.code ?? '';
    this.lan = null; // {port, addresses} for a room on one network
    this.me = null; // my player id
    this.players = new Map(); // id → {id, name, car, paint, ready, at, ping, host}
    this.settings = { event: 'port-combat', laps: 3, ai: true };
    this.state = 'lobby'; // lobby | race
    this.seq = 0; // the race's number in this room
    this.log = null; // what this race has said so far, for a game still loading the track
    this.closed = false;
    this._on = new Map();
    this._offset = 0; // host clock - this clock, ms
    this._samples = [];
    this._heard = performance.now();
    this._timers = [];
  }

  // --- the way in ------------------------------------------------------------------------------

  /** Opens a room on this game. `me`: {name, car, paint}. */
  static async host(mode, me) {
    const link = mode === 'lan' ? new LanHost() : new OnlineHost();
    const s = new Session('host', mode, link);
    if (mode === 'lan') {
      await link.open({ name: `${clean(me.name)}'S ROOM`, players: 1, state: 'lobby' });
      s.lan = { port: link.port, addresses: link.addresses };
    } else {
      s.code = await link.open();
    }
    s.me = 'p0';
    s._next = 1;
    s.players.set('p0', { id: 'p0', name: clean(me.name), car: me.car, paint: me.paint, ready: true, at: 'lobby', ping: 0, host: true });
    s._links = new Map(); // transport id → player id
    s._pending = new Map(); // transport id → timer (a hello is due)
    link.onjoin = (tid) => s._pending.set(tid, setTimeout(() => link.kick(tid, 'No answer from your game.'), 10000));
    link.onleave = (tid) => s._guestGone(tid);
    link.onmessage = (tid, m) => s._fromGuest(tid, m);
    link.ondown = (text, fatal) => (fatal ? s._close(text) : s._emit('notice', text));
    s._every(1000, () => s._hostTick());
    s._roomChanged();
    return s;
  }

  /** Joins a room: online by code, or on one network by address {host, port}. */
  static async join(mode, target, me) {
    const link = mode === 'lan' ? new LanGuest(target) : new OnlineGuest(target);
    const s = new Session('guest', mode, link);
    s.code = mode === 'online' ? target : '';
    // a guest on one network shows the address it joined (the host shows its own)
    if (mode === 'lan') s.lan = { port: target.port, addresses: [target.host] };
    const welcome = new Promise((resolve, reject) => {
      s._welcome = { resolve, reject };
      setTimeout(() => reject(new NetError('timeout', 'The room did not answer. Try again.')), 12000);
    });
    link.onmessage = (m) => s._fromHost(m);
    link.onclose = (why) => {
      s._welcome?.reject(new NetError('closed', why));
      s._close(why);
    };
    await link.open();
    link.send({ t: 'hello', proto: PROTO, name: clean(me.name), car: me.car, paint: me.paint });
    try {
      await welcome;
    } catch (err) {
      link.close();
      throw err;
    }
    s._welcome = null;
    s._ping();
    // the clock: five quick samples, then one a second
    let quick = 0;
    s._every(200, () => quick++ < 5 && s._ping());
    s._every(1000, () => {
      s._ping();
      if (performance.now() - s._heard > SILENCE) {
        s._close('Lost the connection to the host.');
        link.close();
      }
    });
    return s;
  }

  // --- what the screens use --------------------------------------------------------------------

  on(type, fn) {
    if (!this._on.has(type)) this._on.set(type, new Set());
    this._on.get(type).add(fn);
    return () => this._on.get(type)?.delete(fn);
  }

  _emit(type, ...args) {
    for (const fn of [...(this._on.get(type) ?? [])]) {
      try {
        fn(...args);
      } catch (err) {
        console.error(err);
      }
    }
  }

  get isHost() {
    return this.role === 'host';
  }

  /** The host's clock, in milliseconds: the same instant reads the same on every game. */
  now() {
    return performance.now() + this._offset;
  }

  /** The players in the order of the room (the host first, then as they came). */
  list() {
    return [...this.players.values()];
  }

  player(id) {
    return this.players.get(id);
  }

  /** How the room is shown and shared: the code, or the addresses on the network. */
  get label() {
    if (this.mode === 'online') return showCode(this.code);
    const a = this.lan?.addresses?.[0];
    if (!a) return '';
    return this.lan.port === 47800 ? a : `${a}:${this.lan.port}`;
  }

  /** My car or paint changed in the garage, or my name. */
  pick(me) {
    const p = this.players.get(this.me);
    if (!p) return;
    Object.assign(p, { name: clean(me.name) || p.name, car: me.car, paint: me.paint });
    if (this.isHost) this._roomChanged();
    else this.link.send({ t: 'pick', name: p.name, car: p.car, paint: p.paint });
  }

  setReady(on) {
    const p = this.players.get(this.me);
    if (!p || this.isHost) return;
    p.ready = !!on;
    this.link.send({ t: 'ready', on: !!on });
    this._emit('room');
  }

  /** Where this player is: lobby, garage, loading, grid, race, results. */
  at(where) {
    const p = this.players.get(this.me);
    if (!p || p.at === where) return;
    p.at = where;
    if (this.isHost) this._roomChanged();
    else this.link.send({ t: 'at', at: where });
  }

  /** The host's settings: the event, the laps, the field filled with AI or not. */
  set(settings) {
    if (!this.isHost) return;
    Object.assign(this.settings, settings);
    this._roomChanged();
  }

  /** Leaves the room (a host closes it for everyone). */
  leave() {
    if (this.closed) return;
    if (this.isHost) this.link.all({ t: 'bye', why: 'The host closed the room.' });
    else this.link.send({ t: 'bye' });
    // a moment for the goodbye to go out
    setTimeout(() => this.link.close(), 250);
    this._close(null);
  }

  // --- the race --------------------------------------------------------------------------------

  /**
   * The host starts a race with everyone in the room: the humans side by side in the middle of
   * the grid, the AI round them if the field is filled.
   */
  start() {
    if (!this.isHost) return null;
    const humans = this.list();
    const ai = this.settings.ai ? Math.max(0, MAX_DRIVERS - humans.length) : 0;
    const middle = [4, 5, 3, 6, 2, 7, 1, 0];
    const slots = ai ? middle : [0, 1, 2, 3, 4, 5, 6, 7];
    const field = humans.map((p, k) => ({ id: p.id, name: p.name, car: p.car, paint: p.paint, slot: slots[k] }));
    const free = [0, 1, 2, 3, 4, 5, 6, 7].filter((s) => !field.some((f) => f.slot === s));
    for (let k = 0; k < ai; k++) field.push({ id: `a${k}`, ai: k, slot: free[k] });
    this.seq++;
    this.state = 'race';
    const msg = { t: 'start', seq: this.seq, ev: this.settings.event, laps: this.settings.laps, field };
    this.race = msg;
    this.link.all(msg);
    this._roomChanged();
    this._emit('start', msg);
    return msg;
  }

  /** A message of the race to everyone (guests: to the host, who passes it on). */
  send(msg) {
    if (this.closed) return;
    if (this.isHost) {
      msg.by = this.me;
      this._note(msg);
      this.link.all(msg);
    } else this.link.send(msg);
  }

  /**
   * The race's word kept as it goes by: who is on the grid, the lights, the end, who left. A
   * game that is still loading the track when they come finds them here (src/net/netRace.js).
   */
  _note(m) {
    if (m.seq != null && m.seq !== this.seq) return;
    if (this.log?.seq !== this.seq) this.log = { seq: this.seq, loaded: new Set(), gone: new Set(), lights: null, end: null };
    const L = this.log;
    if (m.t === 'loaded') L.loaded.add(m.car);
    else if (m.t === 'lights') L.lights = m.at;
    else if (m.t === 'end') L.end = m.at;
    else if (m.t === 'quit') L.gone.add(m.car);
  }

  /** A guest's own car, thirty times a second. */
  sendCar(state) {
    if (!this.isHost && !this.closed) this.link.fast({ t: 's', c: state });
  }

  /**
   * The host's world, thirty times a second: its own cars (its car, the AI) and every guest's
   * latest, to each guest without its own.
   */
  sendWorld(local) {
    if (!this.isHost || this.closed) return;
    const guests = [];
    for (const p of this.players.values()) if (p.snap && p.id !== this.me) guests.push(p);
    for (const [tid, pid] of this._links) {
      const c = local.slice();
      for (const p of guests) if (p.id !== pid) c.push(p.snap);
      this.link.fast(tid, { t: 'w', c });
    }
  }

  /** The race is over for the room: back to the lobby when everyone is. */
  raceDone() {
    if (!this.isHost) return;
    this.state = 'lobby';
    this._roomChanged();
  }

  // --- the host's side -------------------------------------------------------------------------

  _fromGuest(tid, m) {
    const pid = this._links.get(tid);
    if (!pid) {
      if (m.t !== 'hello') return;
      clearTimeout(this._pending.get(tid));
      this._pending.delete(tid);
      if (m.proto !== PROTO) return this.link.kick(tid, 'Your friend has another version of the game. Both need the same one.');
      if (this.players.size >= MAX_DRIVERS) return this.link.kick(tid, 'The room is full (eight drivers).');
      const id = `p${this._next++}`;
      let name = clean(m.name) || 'DRIVER';
      const taken = new Set(this.list().map((p) => p.name));
      for (let k = 2; taken.has(name); k++) name = `${clean(m.name).slice(0, NAME_MAX - 2)} ${k}`;
      const car = CARS.some((c) => c.id === m.car) ? m.car : CARS[0].id;
      this.players.set(id, { id, name, car, paint: /^#[0-9a-f]{6}$/i.test(m.paint) ? m.paint : '#888888', ready: false, at: 'lobby', ping: 0, host: false, link: tid, heard: performance.now() });
      this._links.set(tid, id);
      this.link.send(tid, { t: 'welcome', you: id, room: this._room() });
      this._roomChanged();
      this._emit('notice', `${name} joined the room`);
      return;
    }
    const p = this.players.get(pid);
    if (!p) return;
    p.heard = performance.now();
    switch (m.t) {
      case 'ping':
        this.link.fast(tid, { t: 'pong', c: m.c, h: this.now() });
        if (Number.isFinite(m.rtt)) p.ping = Math.round(m.rtt);
        return;
      case 's':
        if (Array.isArray(m.c) && m.c[0] === pid && m.c.length < 40) {
          p.snap = m.c;
          this._emit('race', { t: 's', c: m.c });
        }
        return;
      case 'pick':
        p.name = clean(m.name) || p.name;
        if (CARS.some((c) => c.id === m.car)) p.car = m.car;
        if (/^#[0-9a-f]{6}$/i.test(m.paint)) p.paint = m.paint;
        return this._roomChanged();
      case 'ready':
        p.ready = !!m.on;
        return this._roomChanged();
      case 'at':
        p.at = String(m.at).slice(0, 10);
        return this._roomChanged();
      case 'bye':
        this.link.kick(tid, 'Left the room.');
        return this._guestGone(tid);
      default:
    }
    if (!RELAY.has(m.t) || this.state !== 'race') return;
    // the sender is who the host says it is
    m.by = pid;
    if (['fire', 'p', 'k', 'r', 'f', 'loaded', 'quit'].includes(m.t)) m.car = pid;
    if (m.t === 'h') m.to = pid;
    this._note(m);
    this._emit('race', m);
    this.link.all(m, tid);
  }

  _guestGone(tid) {
    clearTimeout(this._pending.get(tid));
    this._pending.delete(tid);
    const pid = this._links.get(tid);
    if (!pid) return;
    this._links.delete(tid);
    const p = this.players.get(pid);
    this.players.delete(pid);
    this._roomChanged();
    if (p) this._emit('notice', `${p.name} left the room`);
    const gone = { t: 'quit', car: pid, by: pid };
    this._note(gone);
    this._emit('race', gone);
    this.link.all(gone);
  }

  _hostTick() {
    const now = performance.now();
    for (const [tid, pid] of this._links) {
      const p = this.players.get(pid);
      if (p && now - p.heard > SILENCE) {
        this.link.kick(tid, 'Lost the connection.');
        this._guestGone(tid);
      }
    }
    // the pings once a second, without a change of the room's own
    this.link.all({ t: 'pings', p: this.list().map((p) => [p.id, p.ping]) });
  }

  _room() {
    return {
      players: this.list().map(({ id, name, car, paint, ready, at, ping, host }) => ({ id, name, car, paint, ready, at, ping, host })),
      settings: this.settings,
      state: this.state,
      seq: this.seq,
      code: this.code,
    };
  }

  /** The room changed: to every guest (gathered, a burst of changes is one message). */
  _roomChanged() {
    this._emit('room');
    if (this._roomTimer) return;
    this._roomTimer = setTimeout(() => {
      this._roomTimer = null;
      if (this.closed) return;
      this.link.all({ t: 'room', room: this._room() });
      if (this.mode === 'lan') window.carshowLan?.info({ players: this.players.size, state: this.state });
    }, 60);
  }

  // --- a guest's side --------------------------------------------------------------------------

  _fromHost(m) {
    this._heard = performance.now();
    switch (m.t) {
      case 'welcome':
        this.me = m.you;
        this._applyRoom(m.room);
        this._welcome?.resolve();
        return;
      case 'nope':
        this._welcome?.reject(new NetError('nope', m.why ?? 'The room said no.'));
        return;
      case 'bye':
        this._welcome?.reject(new NetError('bye', m.why ?? 'The host closed the room.'));
        this._close(m.why ?? 'The host closed the room.');
        this.link.close();
        return;
      case 'room':
        this._applyRoom(m.room);
        this._emit('room');
        return;
      case 'pings':
        for (const [id, ping] of m.p ?? []) {
          const p = this.players.get(id);
          if (p) p.ping = ping;
        }
        this._emit('room');
        return;
      case 'pong':
        return this._pong(m);
      case 'start':
        this.seq = m.seq;
        this.state = 'race';
        this.race = m;
        this._emit('start', m);
        return;
      case 'w':
        for (const c of m.c ?? []) this._emit('race', { t: 's', c });
        return;
      default:
        this._note(m);
        this._emit('race', m);
    }
  }

  _applyRoom(room) {
    if (!room) return;
    const mine = this.players.get(this.me);
    this.players.clear();
    for (const p of room.players ?? []) {
      // my own ready and whereabouts are mine (the room's copy may be a step behind)
      if (p.id === this.me && mine) this.players.set(p.id, { ...p, ready: mine.ready, at: mine.at });
      else this.players.set(p.id, { ...p });
    }
    this.settings = { ...this.settings, ...room.settings };
    this.state = room.state;
    this.seq = room.seq ?? this.seq;
    this.code = room.code || this.code;
  }

  _ping() {
    const rtt = this._samples.length ? Math.min(...this._samples.map((s) => s.rtt)) : undefined;
    this.link.fast({ t: 'ping', c: performance.now(), rtt: this._rtt ?? rtt });
  }

  /**
   * The shared clock, the way NTP does it: the host's time plus half the round trip is now. The
   * sample with the shortest trip of the last ten is the truest (the least time in queues).
   */
  _pong(m) {
    const t1 = performance.now();
    const rtt = t1 - m.c;
    if (!(rtt >= 0 && rtt < 5000)) return;
    this._samples.push({ rtt, offset: m.h + rtt / 2 - t1 });
    if (this._samples.length > 10) this._samples.shift();
    const best = this._samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this._offset = best.offset;
    this._rtt = Math.round(rtt);
    const p = this.players.get(this.me);
    if (p) p.ping = this._rtt;
  }

  // --- both ------------------------------------------------------------------------------------

  _every(ms, fn) {
    this._timers.push(setInterval(fn, ms));
  }

  _close(why) {
    if (this.closed) return;
    this.closed = true;
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
    clearTimeout(this._roomTimer);
    for (const t of this._pending?.values() ?? []) clearTimeout(t);
    if (why) this._emit('closed', why);
  }
}
