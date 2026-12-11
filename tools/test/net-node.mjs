// The room's protocol without the game: a host and two guests on this computer's network hub
// (desktop/lan.cjs), driven through src/net/session.js as the menus drive it. Checks the join,
// the room, names kept apart, the settings, the start and its field, the relay of race messages
// (and that a guest cannot speak for another car), the shared clock, a guest leaving, the host
// closing the room.
//   node tools/test/net-node.mjs
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Hub } = require('../../desktop/lan.cjs');
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
const hub = new Hub();
globalThis.window = {
  carshowLan: {
    host: async (info) => ({ ok: true, ...(await hub.start(info)) }),
    stop: async () => hub.stop(),
    info: (i) => hub.setInfo(i),
  },
};
const { Session } = await import('../../src/net/session.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (what, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
};
const wait = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(20);
  }
  return false;
};

const me = (name, car = 'bmw-m4', paint = '#c8102e') => ({ name, car, paint });
const host = await Session.host('lan', me('Jalol'));
check('host opens a room on this network', host.isHost && host.lan?.port >= 47800, `port ${host.lan?.port}, ${host.label}`);
const target = { host: '127.0.0.1', port: host.lan.port };

const g1 = await Session.join('lan', target, me('Aziz', 'aventador', '#1f6f3f'));
const g2 = await Session.join('lan', target, me('Jalol', 'nexia2', '#ffffff'));
check('two guests join', g1.me && g2.me && g1.me !== g2.me, `${g1.me}, ${g2.me}`);
await wait(() => g1.list().length === 3 && g2.list().length === 3);
const names = g1.list().map((p) => p.name);
check('the room lists three drivers on a guest', names.length === 3, names.join(', '));
check('a name taken twice is told apart', new Set(names).size === 3, names.join(', '));

// a guest's car and ready reach the host and the other guest
g1.pick(me('Aziz', 'concept-gt', '#2b6cff'));
g1.setReady(true);
await wait(() => host.player(g1.me)?.ready && g2.player(g1.me)?.car === 'concept-gt');
check('a pick and ready go round the room', host.player(g1.me)?.ready === true && g2.player(g1.me)?.car === 'concept-gt');
// a bad car or paint is refused
g2.link.send({ t: 'pick', name: 'X', car: 'tank', paint: 'red;}' });
await sleep(200);
check('an unknown car or a bad paint is refused', host.player(g2.me)?.car === 'nexia2', `${host.player(g2.me)?.car} ${host.player(g2.me)?.paint}`);

host.set({ event: 'port-pure', laps: 2, ai: true });
await wait(() => g1.settings.event === 'port-pure' && g1.settings.laps === 2);
check('the host settings reach the guests', g1.settings.event === 'port-pure' && g1.settings.laps === 2);

// the shared clock
await sleep(1600);
const skew = Math.abs(g1.now() - host.now());
check('the shared clock agrees', skew < 15, `${skew.toFixed(2)} ms apart, ping ${g1._rtt} ms`);

// the start and its field
const starts = [];
g1.on('start', (m) => starts.push(['g1', m]));
g2.on('start', (m) => starts.push(['g2', m]));
const msg = host.start();
await wait(() => starts.length === 2);
const f = msg.field;
const humans = f.filter((e) => e.ai == null);
const slots = new Set(f.map((e) => e.slot));
check('the start reaches both guests', starts.length === 2 && starts.every(([, m]) => m.seq === msg.seq));
check('the field: 3 friends and 5 AI on 8 slots', humans.length === 3 && f.length === 8 && slots.size === 8, f.map((e) => `${e.id}@${e.slot}`).join(' '));
check('the friends start in the middle of the grid', humans.every((e) => [4, 5, 3].includes(e.slot)));

// race messages: relayed, signed by the host with the sender
const got = { host: [], g1: [], g2: [] };
host.on('race', (m) => got.host.push(m));
g1.on('race', (m) => got.g1.push(m));
g2.on('race', (m) => got.g2.push(m));
g1.send({ t: 'fire', seq: msg.seq, car: g2.me, w: 'lochin', id: 'x.1', x: 1, z: 2, h: 0, sp: 30 });
await wait(() => got.g2.some((m) => m.t === 'fire') && got.host.some((m) => m.t === 'fire'));
const fire = got.g2.find((m) => m.t === 'fire');
check('a shot goes to everyone else', !!fire && !got.g1.some((m) => m.t === 'fire'));
check('a guest cannot fire for another car', fire?.car === g1.me && fire?.by === g1.me, `car ${fire?.car}, by ${fire?.by}`);

// snapshots: a guest's car reaches the other guest inside the host's world message
g1.sendCar([g1.me, Math.round(g1.now()), 10, 20, 0.5, 30, 0, 0, 0, 0, 100, 0, 0, 0, 5, 0, 0, 0, 0, 0, 3000]);
await sleep(60);
host.sendWorld([[host.me, Math.round(host.now()), 1, 2, 0, 0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 900]]);
await wait(() => got.g2.some((m) => m.t === 's' && m.c[0] === g1.me));
const seen2 = got.g2.filter((m) => m.t === 's').map((m) => m.c[0]);
const seen1 = got.g1.filter((m) => m.t === 's').map((m) => m.c[0]);
check("a guest sees the host's car and the other guest's", seen2.includes(host.me) && seen2.includes(g1.me), seen2.join(','));
check('a guest is not sent its own car', !seen1.includes(g1.me), seen1.join(','));
// a snapshot for another car is dropped
g2.sendCar([g1.me, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
await sleep(100);
check('a guest cannot move another car', host.player(g1.me)?.snap?.[2] === 10);

// the host's own events
host.send({ t: 'lights', seq: msg.seq, at: [1, 2, 3, 4, 5, 6] });
await wait(() => got.g1.some((m) => m.t === 'lights'));
check('the host lights reach a guest and are kept for a late game', g1.log?.seq === msg.seq && g1.log.lights?.length === 6);

// a guest leaves: the room and the race hear it
const gone = g2.me;
g2.leave();
await wait(() => host.list().length === 2 && got.g1.some((m) => m.t === 'quit'));
check('a guest leaving is seen by the room and the race', host.list().length === 2 && got.g1.some((m) => m.t === 'quit' && m.car === gone), gone);

// the host closes the room
let closed = null;
g1.on('closed', (why) => (closed = why));
host.leave();
await wait(() => closed);
check('the host closing the room sends the guest back', !!closed, closed);
await sleep(400);
check('the hub stopped', !hub.wss, hub.wss ? 'still listening' : 'closed');
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
