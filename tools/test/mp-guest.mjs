// A room's race from a guest's side: a bot in this script hosts on this network (the program's
// hub, run here), the game in a window finds the room in its list and joins by address through
// its menus. The bot runs the race the way a host's game does: the lights on the shared clock,
// the world thirty times a second (its car and six AI along the track), a wreck and a respawn, a
// pod taken, a mine laid and set off, a rocket at the guest, its own finish, the end. Measured:
// the AI as the guest draws them against where the host has them, the lights, the hit, the
// results, back in the room, the room closed by the host.
//   node tools/test/mp-guest.mjs <cdpPort> <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { connect } from './cdp.mjs';

const [port = '9334', outDir = 'E:/tmp/mp-guest'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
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

const page = await connect(Number(port));
const sleep = page.sleep;
let failed = 0;
const check = (what, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
};
const shot = async (name, wait = 500) => {
  await sleep(wait);
  await page.shot(join(outDir, `${name}.png`));
  console.log('  shot', name);
};
const K = { ENTER: ['Enter', 'Enter', 13], W: ['KeyW', 'w', 87], S: ['KeyS', 's', 83] };
const key = (k, hold) => page.key(...k, hold);
const ev = (x) => page.ev(x);
const screen = () => ev(`__show.app.frontend.screen`);
const focusAct = (sel) => ev(`(() => { const fe = __show.app.frontend; fe._focus(fe._items().findIndex((b) => b.matches('${sel}')), false); return 1; })()`);

// --- the bot's room --------------------------------------------------------------------------------
const host = await Session.host('lan', { name: 'Bekzod', car: 'concept-gt', paint: '#b3121d' });
host.set({ laps: 1, ai: true });
const heard = { t: {} };
host.on('race', (m) => {
  if (m.t !== 's') (heard.t[m.t] ??= []).push(m);
});

// --- the game finds it and joins -------------------------------------------------------------------
await page.send('Page.navigate', { url: 'http://127.0.0.1:5173/' });
await sleep(1500);
await page.waitFor(`!!window.__show?.app?.frontend?.intro`);
await ev(`__show.app.frontend.intro.skip?.(), __show.app.frontend._introDone?.(), 1`);
await sleep(800);
await key(K.ENTER);
await sleep(600);
await ev(`__show.app.graphics.choose('low'), 1`);
await focusAct('[data-act=multiplayer]');
await key(K.ENTER);
await sleep(600);
await page.waitFor(`!!document.querySelector('.fe-mp__room')`, 8000).catch(() => {});
const listed = await ev(`[...document.querySelectorAll('.fe-mp__room')].map((b) => b.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')`);
check('the room shows up in the list on this network', /BEKZOD'S ROOM/.test(listed), listed);
await shot('01-online-rooms');
// the name, then the address typed
await ev(`(() => { const i = document.querySelector('#fe-mp-name'); i.value = ''; i.focus(); return 1; })()`);
await page.send('Input.insertText', { text: 'Jalol' });
await key(K.ENTER);
await ev(`(() => { const i = document.querySelector('#fe-mp-addr'); i.value = ''; i.focus(); return 1; })()`);
await page.send('Input.insertText', { text: '127.0.0.1' });
await key(K.ENTER);
await page.waitFor(`__show.app.frontend.screen === 'lobby'`, 10000);
await sleep(500);
const me = await ev(`__show.app.frontend.mp.session.me`);
check('the game joins by the typed address', me === 'p1' && host.list().length === 2, me);
check("the guest's lobby shows the host's address", (await ev(`document.querySelector('#fe-lb-code').textContent`)) === '127.0.0.1');
check('the host settings show, not changeable', (await ev(`document.querySelectorAll('#fe-lb-set button:disabled').length`)) === 9);
await focusAct('[data-mp=ready]');
await key(K.ENTER);
await sleep(400);
check('Ready reaches the host', host.player('p1')?.ready === true);
await shot('02-lobby-guest');

// --- the race ----------------------------------------------------------------------------------------
const start = host.start();
await page.waitFor(`!!(__show.app.ride?.active && __show.app.ride.net && __show.app.ride.race)`, 120000);
check('the guest is on the grid of the host race', (await ev(`__show.app.ride.net.isHost`)) === false && (await ev(`__show.app.ride.net.seq`)) === start.seq);
const T = JSON.parse(
  await ev(`(() => { const t = __show.app.ride.track, c = t.centre; return JSON.stringify({ slots: t.slots, startI: t.startI, n: c.count, step: c.step, x: [...c.x], z: [...c.z], nx: [...c.nx], nz: [...c.nz] }); })()`),
);
// cars along their lanes: closed form, from a start time, to a top speed
const lane = (slot, vmax, t0 = 0, a = 7) => {
  const S = T.slots[slot];
  const dist = (t) => {
    const u = t - t0;
    return u <= 0 ? 0 : u < vmax / a ? (a * u * u) / 2 : (vmax * vmax) / (2 * a) + vmax * (u - vmax / a);
  };
  const at = (s) => {
    const f = S.i + s / T.step;
    const i0 = Math.floor(f);
    const u = f - i0;
    const p = ((i0 % T.n) + T.n) % T.n;
    const q = (p + 1) % T.n;
    const L = (m, k) => m + (k - m) * u;
    return { x: L(T.x[p] + T.nx[p] * S.off, T.x[q] + T.nx[q] * S.off), z: L(T.z[p] + T.nz[p] * S.off, T.z[q] + T.nz[q] * S.off) };
  };
  return (t) => {
    const s = dist(t);
    const p = at(s);
    const f = at(s + 2);
    const b = at(s - 2);
    const h = Math.atan2(f.x - b.x, f.z - b.z);
    const u = t - t0;
    const sp = u <= 0 ? 0 : Math.min(vmax, a * u);
    return { x: p.x, z: p.z, h, sp, prog: Math.round((((S.i - T.startI + T.n / 2) % T.n) + T.n) % T.n - T.n / 2 + s / T.step) };
  };
};
const cars = new Map();
for (const e of start.field) {
  if (e.id === 'p1') continue;
  cars.set(e.id, e.id === 'p0' ? lane(e.slot, 30, 4, 8) : lane(e.slot, 24 + 2 * e.ai));
}
let goAt = null;
const wrecked = new Set();
let fired = null;
const world = setInterval(() => {
  const now = host.now();
  const t = goAt ? (now - goAt) / 1000 : 0;
  const out = [];
  for (const [id, f] of cars) {
    const p = f(t);
    const q = f(t + 0.05);
    const yr = (Math.atan2(Math.sin(q.h - p.h), Math.cos(q.h - p.h)) / 0.05) || 0;
    const w = wrecked.has(id);
    out.push([id, Math.round(now), +p.x.toFixed(2), +p.z.toFixed(2), +p.h.toFixed(3), w ? 0 : +p.sp.toFixed(2), 0, w ? 0 : +yr.toFixed(3), 0, w ? 1 : 0, w ? 0 : 100, 0, 0, 0, p.prog, 0, 0, 0, 0, 0, id === 'p0' ? 4800 : 0]);
  }
  host.sendWorld(out);
  // the host's car fires at the guest's from behind
  const g = host.player('p1')?.snap;
  if (!fired && goAt && t > 4 && g) {
    const p = cars.get('p0')(t);
    const dx = g[2] - p.x;
    const dz = g[3] - p.z;
    if (Math.hypot(dx, dz) < 110 && dx * Math.sin(p.h) + dz * Math.cos(p.h) > 0) {
      fired = { t, d: Math.hypot(dx, dz) };
      host.send({ t: 'fire', seq: start.seq, car: 'p0', w: 'lochin', b: 0, id: 'p0.1', x: +p.x.toFixed(2), z: +p.z.toFixed(2), h: +p.h.toFixed(3), sp: p.sp, tg: 'p1' });
    }
  }
}, 1000 / 30);

// the lights once the guest is on the grid
await (async () => {
  const end = Date.now() + 60000;
  while (Date.now() < end && !(heard.t.loaded ?? []).some((m) => m.car === 'p1')) await sleep(100);
})();
check('the guest says it is on the grid', (heard.t.loaded ?? []).some((m) => m.car === 'p1' && m.seq === start.seq));
const base = host.now() + 1500;
const lights = [0, 1, 2, 3, 4].map((k) => base + k * 1000).concat(base + 5200);
host.send({ t: 'lights', seq: start.seq, at: lights });
goAt = lights[5];
await sleep(2700);
check('the guest lights the same lamps', (await ev(`__show.app.ride.race.lit`)) === 2 || (await ev(`__show.app.ride.race.lit`)) === 3, `lamp ${await ev(`__show.app.ride.race.lit`)}`);
await page.waitFor(`__show.app.ride.race.state === 'go'`, 10000);
check('the guest goes at the host instant', (await ev(`__show.app.ride.race.goAt`)) === goAt);
await page.keyDown(...K.W);
await sleep(3000);
await page.keyUp(...K.W);
await key(K.S, 1500);

// the AI as the guest draws them
const errs = [];
for (let k = 0; k < 24; k++) {
  const r = JSON.parse(await ev(`JSON.stringify(__show.app.ride.combat.field.filter((x) => /^a\\d$/.test(x.netId)).map((x) => [x.netId, x._followed, x.x, x.z]))`));
  for (const [id, tf, x, z] of r) {
    const p = cars.get(id)((tf - goAt) / 1000);
    errs.push(Math.hypot(x - p.x, z - p.z));
  }
  await sleep(200);
}
errs.sort((a, b) => a - b);
check('the AI are drawn where the host has them', errs[Math.floor(errs.length * 0.9)] < 1.5, `${errs.length} samples, 90% ${errs[Math.floor(errs.length * 0.9)].toFixed(2)} m, max ${errs.at(-1).toFixed(2)} m`);
check("the host's name over its car", (await ev(`[...document.querySelectorAll('.net-tag b')].map((b) => b.textContent).join()`)) === 'BEKZOD');
await shot('03-guest-race', 0);

// the host's events: a wreck, a pod, a mine
host.send({ t: 'k', seq: start.seq, car: 'a0', from: 'p0', kind: 'lochin' });
wrecked.add('a0');
host.send({ t: 'p', seq: start.seq, k: 0, car: 'a1' });
// a mine from the slowest car still running (a1): nobody comes up behind it before the check
const a1 = cars.get('a1')((host.now() - goAt) / 1000);
host.send({ t: 'fire', seq: start.seq, car: 'a1', w: 'tuzoq', b: 0, id: 'a1.1', x: +a1.x.toFixed(2), z: +a1.z.toFixed(2), h: +a1.h.toFixed(3), sp: a1.sp, tg: null });
await sleep(300); // before the mine arms
check('an AI wrecked in the host game burns here too', (await ev(`!!__show.app.ride.combat.field.find((x) => x.netId === 'a0').wreck`)) === true);
check('a pod taken in the host game is gone here', (await ev(`__show.app.ride.combat.pods[0].active`)) === false);
check('a mine laid in the host game lies here', (await ev(`__show.app.ride.combat.weapons.mines.some((m) => m.id === 'a1.1.0' && !m.dead)`)) === true);
await shot('04-guest-events', 0);
host.send({ t: 'm', seq: start.seq, id: 'a1.1.0' });
await sleep(400);
check('the mine goes off when the host says', (await ev(`!__show.app.ride.combat.weapons.mines.some((m) => m.id === 'a1.1.0' && !m.dead)`)) === true);
wrecked.delete('a0');
host.send({ t: 'r', seq: start.seq, car: 'a0', hp: 100 });
await sleep(400);
check('the AI is back on the road when the host says', (await ev(`!__show.app.ride.combat.field.find((x) => x.netId === 'a0').wreck`)) === true);

// the rocket from the host's car
const fireEnd = Date.now() + 25000;
while (!fired && Date.now() < fireEnd) await sleep(300);
check("the host's car fires at the guest", !!fired, fired && `from ${fired.d.toFixed(0)} m at ${fired.t.toFixed(1)} s`);
await sleep(4000);
const hp = await ev(`Math.round(__show.app.ride.combat.player.health)`);
const h = (heard.t.h ?? []).filter((m) => m.from === 'p0' && m.to === 'p1');
const x = (heard.t.x ?? []).filter((m) => m.s === 'p0.1.0');
check('the guest takes the hit in its own game and tells the host', hp < 100 && h.length >= 1, `health ${hp}, reports ${h.map((m) => `${m.kind} ${m.dmg}${m.bl ? ` ${m.bl}` : ''}`).join(', ')}`);
check("the host's rocket ends once", x.length === 1, x.map((m) => `${m.c} at ${m.x},${m.z}`).join('; '));

// the host finishes, the end, the race over
host.send({ t: 'f', seq: start.seq, car: 'p0', total: 61.234, laps: [61.234] });
host.send({ t: 'end', seq: start.seq, at: host.now() + 3000 });
await sleep(1200);
check('the guest counts down to the end', !!(await ev(`__show.app.ride._endAt`)));
await sleep(2200);
host.send({ t: 'over', seq: start.seq });
host.raceDone();
await page.waitFor(`__show.app.frontend.screen === 'results'`, 8000);
await sleep(400);
const res = await ev(`[...document.querySelectorAll('#fe-res-table tbody tr')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 2).join(' | ')`);
check('the results have the host first and the guest out (DNF)', /^1BEKZOD/.test(res) && /DNF/.test(await ev(`document.querySelector('#fe-res-hero').textContent`)), res);
await shot('05-guest-results', 300);
clearInterval(world);
await ev(`__show.app.frontend._activate(document.querySelector('section[data-screen=results] [data-act=continue]')), 1`);
await page.waitFor(`__show.app.frontend.screen === 'lobby' && !__show.app.ride?.active`, 15000);
await sleep(500);
check('back in the room; the host sees it', host.player('p1')?.at === 'lobby');

// the host closes the room
host.leave();
await page.waitFor(`__show.app.frontend.screen === 'online'`, 8000).catch(() => {});
await sleep(300);
const why = await ev(`document.querySelector('#fe-mp-status').textContent`);
check('the host closing the room sends the guest back, with why', (await screen()) === 'online' && /closed/.test(why), why);
await shot('06-guest-closed', 200);
const logs = page.logs.filter((l) => !/DevTools|Autofill|deprecat/i.test(l));
check('no errors in the game', logs.length === 0, logs.slice(-6).join(' || '));
console.log(failed ? `${failed} FAILED` : 'all passed');
page.close();
await sleep(300);
process.exit(failed ? 1 : 0);
