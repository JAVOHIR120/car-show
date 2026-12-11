// The wires between the games in a room: a star, every guest linked to the host alone.
//
// Online: WebRTC data channels, found through PeerJS's public matchmaking server by a six-letter
// room code (the host's peer id). Two channels a guest: one reliable and ordered (the lobby, the
// race's events), one unordered (the cars' positions thirty times a second, where a late one is
// thrown away rather than waited for). STUN finds a direct path; PeerJS's own TURN relay carries
// the race when the routers allow none.
//
// One network (LAN): the program's switchboard (desktop/lan.cjs) over WebSocket, no internet.
//
// Host side: open(), send(id, msg), fast(id, msg), all(msg, except), kick(id, why), close();
// it calls onjoin(id), onleave(id), onmessage(id, msg), ondown(text) (matchmaking lost).
// Guest side: open(), send(msg), fast(msg), close(); it calls onmessage(msg), onclose(why).
export const PREFIX = 'carshow-r1-'; // the game's own corner of the public server
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L: read aloud, typed from a phone
export const CODE_LENGTH = 6;
const CONNECT_TIMEOUT = 20000;

/** A fresh room code: six characters, about 900 million of them. */
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH));
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** What a friend typed (spaces, a dot or a dash, small letters) as a code, or null. */
export function cleanCode(s) {
  const c = String(s ?? '')
    .toUpperCase()
    .replace(/[\s·.-]/g, '');
  // characters outside the alphabet (0, O, 1, I, L) are never in a code
  if (c.length !== CODE_LENGTH || [...c].some((ch) => !ALPHABET.includes(ch))) return null;
  return c;
}

/** The code as people say it: K7Q·X2M. */
export const showCode = (c) => (c ? `${c.slice(0, 3)}·${c.slice(3)}` : '');

/** Why a connection failed, in words for the screen. */
export class NetError extends Error {
  constructor(kind, text) {
    super(text);
    this.kind = kind;
  }
}

let peerjs = null;
async function loadPeer() {
  peerjs ??= import('peerjs');
  return (await peerjs).Peer;
}

const peerText = (type) =>
  ({
    'peer-unavailable': 'No room with that code. Check the code with your friend.',
    'unavailable-id': 'That room code is taken.',
    network: 'Could not reach the matchmaking server. Check the internet connection, or play on one network (LAN).',
    'server-error': 'The matchmaking server is not answering. Try again in a minute, or play on one network (LAN).',
    'socket-error': 'Could not reach the matchmaking server. Check the internet connection, or play on one network (LAN).',
    'socket-closed': 'The matchmaking server closed the connection. Try again.',
    'browser-incompatible': 'This version cannot open network connections.',
    webrtc: 'The direct connection failed. Your networks may block it: try another network, or play on one network (LAN).',
  })[type] ?? 'The connection failed. Try again.';

// --- online: the host --------------------------------------------------------------------------

export class OnlineHost {
  constructor() {
    this.peer = null;
    this.code = '';
    this.guests = new Map(); // id → {peerId, r, f}
    this.byPeer = new Map(); // remote peer id → id
    this.next = 1;
    this.closed = false;
  }

  /** Opens a room under a new code (a few tries if a code is taken). Resolves with the code. */
  async open() {
    const Peer = await loadPeer();
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = newCode();
      try {
        await this._open(Peer, code);
        this.code = code;
        return code;
      } catch (err) {
        this.peer?.destroy();
        this.peer = null;
        if (err.kind !== 'unavailable-id') throw err;
      }
    }
    throw new NetError('unavailable-id', 'Could not get a room code. Try again.');
  }

  _open(Peer, code) {
    return new Promise((resolve, reject) => {
      const peer = new Peer(PREFIX + code, { debug: 0 });
      this.peer = peer;
      let opened = false;
      const timer = setTimeout(() => !opened && reject(new NetError('network', peerText('network'))), CONNECT_TIMEOUT);
      peer.on('open', () => {
        opened = true;
        clearTimeout(timer);
        resolve();
      });
      peer.on('error', (err) => {
        if (!opened) {
          clearTimeout(timer);
          reject(new NetError(err.type, peerText(err.type)));
          return;
        }
        // after the room is open: a guest's failed connection is that guest's affair
        if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) this.ondown?.(peerText(err.type));
      });
      // The matchmaking server went away: the races in progress go on (they are direct), only
      // new friends cannot find the room until it is back.
      peer.on('disconnected', () => {
        if (this.closed) return;
        this.ondown?.('Lost the matchmaking server: friends already here play on; new ones cannot join until it is back.');
        setTimeout(() => !this.closed && peer.disconnected && !peer.destroyed && peer.reconnect(), 3000);
      });
      peer.on('connection', (conn) => this._connection(conn));
    });
  }

  _connection(conn) {
    const pid = conn.peer;
    let id = this.byPeer.get(pid);
    if (id === undefined) {
      if (this.guests.size >= 7) {
        conn.on('open', () => {
          conn.send({ t: 'nope', why: 'The room is full (eight drivers).' });
          setTimeout(() => conn.close(), 500);
        });
        return;
      }
      id = this.next++;
      this.byPeer.set(pid, id);
      this.guests.set(id, { peerId: pid, r: null, f: null, joined: false });
    }
    const g = this.guests.get(id);
    const slot = conn.label === 'f' ? 'f' : 'r';
    g[slot] = conn;
    conn.on('open', () => {
      if (slot === 'r' && !g.joined) {
        g.joined = true;
        this.onjoin?.(id);
      }
    });
    conn.on('data', (m) => {
      if (m && typeof m === 'object') this.onmessage?.(id, m);
    });
    const gone = () => {
      if (slot !== 'r' || this.guests.get(id) !== g) return;
      this._drop(id);
    };
    conn.on('close', gone);
    conn.on('error', gone);
  }

  _drop(id) {
    const g = this.guests.get(id);
    if (!g) return;
    this.guests.delete(id);
    this.byPeer.delete(g.peerId);
    try {
      g.r?.close();
      g.f?.close();
    } catch {
      /* already closed */
    }
    if (g.joined) this.onleave?.(id);
  }

  send(id, msg) {
    const c = this.guests.get(id)?.r;
    if (c?.open) c.send(msg);
  }

  /** The unordered channel when it is up, else the reliable one. */
  fast(id, msg) {
    const g = this.guests.get(id);
    const c = g?.f?.open ? g.f : g?.r;
    if (c?.open) c.send(msg);
  }

  all(msg, except) {
    for (const id of this.guests.keys()) if (id !== except) this.send(id, msg);
  }

  kick(id, why) {
    this.send(id, { t: 'bye', why });
    setTimeout(() => this._drop(id), 300);
  }

  close() {
    this.closed = true;
    for (const id of [...this.guests.keys()]) this._drop(id);
    this.peer?.destroy();
    this.peer = null;
  }
}

// --- online: a guest ---------------------------------------------------------------------------

export class OnlineGuest {
  constructor(code) {
    this.code = code;
    this.peer = null;
    this.r = null;
    this.f = null;
    this.closed = false;
  }

  async open() {
    const Peer = await loadPeer();
    await new Promise((resolve, reject) => {
      const peer = new Peer({ debug: 0 });
      this.peer = peer;
      let done = false;
      const fail = (err) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err);
      };
      const timer = setTimeout(
        () => fail(new NetError('timeout', 'The host did not answer. Their network may block direct connections: try another network, or play on one network (LAN).')),
        CONNECT_TIMEOUT,
      );
      peer.on('error', (err) => {
        if (!done) fail(new NetError(err.type, peerText(err.type)));
        else if (err.type === 'webrtc' || err.type === 'peer-unavailable') this._lost('The connection to the host failed.');
      });
      peer.on('open', () => {
        const target = PREFIX + this.code;
        const r = peer.connect(target, { label: 'r', reliable: true, serialization: 'json' });
        this.r = r;
        r.on('open', () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          // the fast channel joins when it can; until then the reliable one carries all
          this.f = peer.connect(target, { label: 'f', reliable: false, serialization: 'json' });
          this.f.on('data', (m) => m && typeof m === 'object' && this.onmessage?.(m));
          resolve();
        });
        r.on('data', (m) => m && typeof m === 'object' && this.onmessage?.(m));
        r.on('close', () => (done ? this._lost('The host left.') : fail(new NetError('closed', 'The host closed the connection.'))));
        r.on('error', () => (done ? this._lost('The connection to the host failed.') : fail(new NetError('webrtc', peerText('webrtc')))));
      });
    });
  }

  _lost(why) {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.(why);
    this.peer?.destroy();
  }

  send(msg) {
    if (this.r?.open) this.r.send(msg);
  }

  fast(msg) {
    const c = this.f?.open ? this.f : this.r;
    if (c?.open) c.send(msg);
  }

  close() {
    this.closed = true;
    this.peer?.destroy();
    this.peer = null;
  }
}

// --- one network: the switchboard in the program -----------------------------------------------

/** True when the program offers rooms on one network (the Windows game, not a web page). */
export const lanAvailable = () => typeof window !== 'undefined' && !!window.carshowLan;

export class LanHost {
  constructor() {
    this.ws = null;
    this.port = 0;
    this.addresses = [];
    this.guests = new Set();
    this.closed = false;
  }

  async open(info) {
    const lan = window.carshowLan;
    if (!lan) throw new NetError('lan', 'Rooms on one network need the Windows game.');
    const r = await lan.host(info);
    if (!r?.ok) throw new NetError('lan', 'Could not open a port for the room. Close other copies of the game and try again.');
    this.port = r.port;
    this.addresses = r.addresses ?? [];
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${r.port}/host?token=${r.token}`);
      this.ws = ws;
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new NetError('lan', 'Could not open the room on this computer.'));
      ws.onmessage = (e) => this._in(e.data);
      ws.onclose = () => {
        if (this.closed) return;
        this.closed = true;
        this.ondown?.('The room on this network closed.', true);
      };
    });
  }

  _in(data) {
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (m.join != null) {
      this.guests.add(m.join);
      this.onjoin?.(m.join);
    } else if (m.left != null) {
      if (this.guests.delete(m.left)) this.onleave?.(m.left);
    } else if (m.from != null && m.m && typeof m.m === 'object') this.onmessage?.(m.from, m.m);
  }

  _out(obj) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  send(id, msg) {
    this._out({ to: id, m: msg });
  }

  fast(id, msg) {
    this.send(id, msg);
  }

  all(msg, except) {
    this._out({ to: '*', ex: except, m: msg });
  }

  kick(id, why) {
    this.send(id, { t: 'bye', why });
    setTimeout(() => this._out({ kick: id, why }), 300);
  }

  close() {
    this.closed = true;
    this.ws?.close();
    this.ws = null;
    window.carshowLan?.stop();
  }
}

/** "192.168.1.23" or "192.168.1.23:47801" → a WebSocket address. */
export function lanAddress(s) {
  const t = String(s ?? '').trim();
  const m = /^([a-z0-9.-]+|\[[0-9a-f:]+\])(?::(\d{2,5}))?$/i.exec(t);
  if (!m) return null;
  return { host: m[1], port: Number(m[2] ?? 47800) };
}

export class LanGuest {
  constructor(address) {
    this.address = address; // {host, port}
    this.ws = null;
    this.closed = false;
  }

  open() {
    return new Promise((resolve, reject) => {
      let opened = false;
      const ws = new WebSocket(`ws://${this.address.host}:${this.address.port}/`);
      this.ws = ws;
      const timer = setTimeout(() => {
        if (opened) return;
        ws.close();
        reject(new NetError('timeout', 'No game answered at that address. Check the address, and that the host allowed Car Show through the Windows firewall.'));
      }, 8000);
      ws.onopen = () => {
        opened = true;
        clearTimeout(timer);
        resolve();
      };
      ws.onmessage = (e) => {
        let m;
        try {
          m = JSON.parse(e.data);
        } catch {
          return;
        }
        if (m && typeof m === 'object') this.onmessage?.(m);
      };
      ws.onclose = (e) => {
        clearTimeout(timer);
        if (!opened) {
          reject(new NetError('closed', e.code === 4001 ? 'The room is full (eight drivers).' : 'No game answered at that address. Check the address, and that the host allowed Car Show through the Windows firewall.'));
          return;
        }
        if (this.closed) return;
        this.closed = true;
        this.onclose?.(e.code === 4002 ? e.reason || 'Removed from the room.' : e.code === 4000 ? 'The host closed the room.' : 'Lost the connection to the host.');
      };
    });
  }

  send(msg) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  fast(msg) {
    this.send(msg);
  }

  close() {
    this.closed = true;
    this.ws?.close();
    this.ws = null;
  }
}
