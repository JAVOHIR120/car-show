// Play on one network (LAN). The game in the window holds the room (the lobby, the race); this
// process is its switchboard only: a WebSocket server the friends' games connect to, and a beacon
// on the network so their games list the room without anyone typing an address. Rooms over the
// internet do not come through here (WebRTC, src/net/transport.js).
//
// The host's own page connects as /host with a secret token; every other connection is a guest.
// Guest → host: the guest's message, wrapped as {from, m}. Host → guests: {to: id | '*', ex, m}.
// The hub also tells the host when a guest arrives ({join}) or goes ({left}).
const { WebSocketServer } = require('ws');
const dgram = require('node:dgram');
const os = require('node:os');
const crypto = require('node:crypto');

const PORT = 47800; // the room's port (the next free one, up to +9)
const BEACON = 47799; // where rooms announce themselves, once a second
const GUESTS = 7; // eight cars on the grid
const MAX_BYTES = 64 * 1024;

/** This computer's addresses on its networks (IPv4, not the loopback), with their broadcasts. */
function networks() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      const broadcast = ip.map((b, k) => (b & mask[k]) | (~mask[k] & 255)).join('.');
      // adapters of virtual machines and VPNs last: a friend is on the Wi-Fi or the cable
      const virtual = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|Loopback|TAP|Tailscale|ZeroTier|Hamachi/i.test(name);
      out.push({ name, address: a.address, broadcast, virtual });
    }
  }
  return out.sort((a, b) => a.virtual - b.virtual);
}

class Hub {
  constructor() {
    this.wss = null;
    this.port = 0;
    this.token = '';
    this.host = null;
    this.guests = new Map(); // id → socket
    this.next = 1;
    this.info = { name: 'Car Show', players: 1, max: GUESTS + 1, state: 'lobby' };
    this.beacon = null;
    this.timer = null;
  }

  /** Opens the room's port; resolves with what the page needs to connect and to show. */
  async start(info) {
    if (info) this.setInfo(info);
    if (!this.wss) {
      this.token = crypto.randomBytes(16).toString('hex');
      let last;
      for (let port = PORT; port < PORT + 10 && !this.wss; port++) {
        try {
          this.wss = await listen(port);
          this.port = port;
        } catch (err) {
          last = err;
          if (err.code !== 'EADDRINUSE' && err.code !== 'EACCES') throw err;
        }
      }
      if (!this.wss) throw last ?? new Error('no free port');
      this.wss.on('connection', (ws, req) => this._connection(ws, req));
      this.timer = setInterval(() => this._tick(), 1000);
      this._openBeacon();
    }
    return { port: this.port, token: this.token, addresses: networks().map((n) => n.address) };
  }

  setInfo(info) {
    this.info = { ...this.info, ...info };
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    for (const ws of this.guests.values()) ws.close(4000, 'host left');
    this.guests.clear();
    this.host?.close(1000, 'closed');
    this.host = null;
    this.wss?.close();
    this.wss = null;
    try {
      this.beacon?.close();
    } catch {
      /* already closed */
    }
    this.beacon = null;
  }

  _connection(ws, req) {
    const url = new URL(req.url, 'ws://x');
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    if (url.pathname === '/host') {
      if (!local || url.searchParams.get('token') !== this.token) return ws.close(4003, 'not the host');
      this.host?.close(4000, 'replaced');
      this.host = ws;
      ws.on('message', (data) => this._fromHost(data));
      ws.on('close', () => {
        if (this.host !== ws) return;
        // the room is gone with its page
        this.stop();
      });
      return;
    }
    if (!this.host) return ws.close(4004, 'no room');
    if (this.guests.size >= GUESTS) return ws.close(4001, 'full');
    const id = this.next++;
    this.guests.set(id, ws);
    const ip = String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    this._toHost({ join: id, ip });
    ws.on('message', (data, binary) => {
      if (binary || data.length > MAX_BYTES) return;
      let m;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      // re-written, so a guest cannot speak as another (the host reads `from`)
      this._toHost({ from: id, m });
    });
    ws.on('close', () => {
      if (this.guests.get(id) !== ws) return;
      this.guests.delete(id);
      this._toHost({ left: id });
    });
    ws.on('error', () => {});
  }

  _fromHost(data) {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg.kick != null) {
      this.guests.get(msg.kick)?.close(4002, String(msg.why ?? 'removed').slice(0, 100));
      return;
    }
    const text = JSON.stringify(msg.m);
    if (msg.to === '*') {
      for (const [id, ws] of this.guests) if (id !== msg.ex && ws.readyState === 1) ws.send(text);
    } else {
      const ws = this.guests.get(msg.to);
      if (ws?.readyState === 1) ws.send(text);
    }
  }

  _toHost(obj) {
    if (this.host?.readyState === 1) this.host.send(JSON.stringify(obj));
  }

  /** Once a second: drop the silent connections, announce the room. */
  _tick() {
    for (const ws of [this.host, ...this.guests.values()]) {
      if (!ws) continue;
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      try {
        ws.ping();
      } catch {
        /* closing */
      }
    }
    this._announce();
  }

  _openBeacon() {
    try {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('error', () => {});
      s.bind(0, () => {
        try {
          s.setBroadcast(true);
        } catch {
          /* no broadcast on this system: friends type the address */
        }
      });
      this.beacon = s;
    } catch {
      this.beacon = null;
    }
  }

  _announce() {
    if (!this.beacon || !this.host) return;
    const text = Buffer.from(JSON.stringify({ g: 'carshow', v: 1, port: this.port, ...this.info, players: Math.min(this.info.players, GUESTS + 1) }));
    const targets = new Set(['255.255.255.255', ...networks().map((n) => n.broadcast)]);
    for (const t of targets) this.beacon.send(text, BEACON, t, () => {});
  }
}

function listen(port) {
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({ port, maxPayload: MAX_BYTES, perMessageDeflate: false });
    const fail = (err) => {
      wss.close();
      reject(err);
    };
    wss.once('error', fail);
    wss.once('listening', () => {
      wss.off('error', fail);
      wss.on('error', () => {});
      resolve(wss);
    });
  });
}

/** Listens for rooms announced on the network; calls `report` with the list once a second. */
class Scanner {
  constructor() {
    this.sock = null;
    this.rooms = new Map();
    this.timer = null;
  }

  start(report) {
    this.report = report;
    if (this.sock) return true;
    try {
      const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      s.on('error', () => {});
      s.on('message', (buf, from) => {
        if (buf.length > 2048) return;
        let m;
        try {
          m = JSON.parse(String(buf));
        } catch {
          return;
        }
        if (m?.g !== 'carshow' || !Number.isInteger(m.port)) return;
        const key = `${from.address}:${m.port}`;
        this.rooms.set(key, {
          address: from.address,
          port: m.port,
          name: String(m.name ?? '').slice(0, 24),
          players: Number(m.players) || 1,
          max: Number(m.max) || 8,
          state: String(m.state ?? 'lobby'),
          v: Number(m.v) || 0,
          seen: Date.now(),
        });
      });
      s.bind(BEACON);
      this.sock = s;
      this.timer = setInterval(() => this._send(), 1000);
      return true;
    } catch {
      return false;
    }
  }

  _send() {
    const now = Date.now();
    for (const [k, r] of this.rooms) if (now - r.seen > 3500) this.rooms.delete(k);
    this.report?.([...this.rooms.values()].map(({ seen, ...r }) => r));
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
    try {
      this.sock?.close();
    } catch {
      /* already closed */
    }
    this.sock = null;
    this.rooms.clear();
    this.report = null;
  }
}

/**
 * Wires the hub and the scanner to a window's page (see preload.cjs). One room per program.
 * @param {import('electron').IpcMain} ipcMain
 */
function install(ipcMain, app) {
  const hub = new Hub();
  const scanner = new Scanner();
  ipcMain.handle('lan:host', async (_e, info) => {
    try {
      return { ok: true, ...(await hub.start(info)) };
    } catch (err) {
      return { ok: false, error: String(err?.code ?? err?.message ?? err) };
    }
  });
  ipcMain.handle('lan:stop', () => hub.stop());
  ipcMain.on('lan:info', (_e, info) => hub.setInfo(info));
  ipcMain.handle('lan:scan', (e, on) => {
    if (!on) {
      scanner.stop();
      return true;
    }
    const sender = e.sender;
    return scanner.start((list) => {
      if (!sender.isDestroyed()) sender.send('lan:rooms', list);
    });
  });
  ipcMain.handle('lan:addresses', () => networks().map((n) => n.address));
  app.on('before-quit', () => {
    hub.stop();
    scanner.stop();
  });
  return { hub, scanner };
}

module.exports = { install, Hub, Scanner, networks, PORT, BEACON };
