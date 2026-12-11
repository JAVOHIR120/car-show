// A room's race end to end: the game in a window hosts on this network through its menus, a bot
// in this script joins as a friend (src/net/session.js over the network hub), takes its slot,
// waits for the lights, drives a lap along the centre line, fires a rocket at the host and
// finishes. Measured: where the game draws the bot against where the bot really is (the dead
// reckoning), what the bot hears of the host's world (its car, the AI), the events both ways,
// the lights, the results, the room after the race, a second race, leaving and closing.
//   node tools/test/mp-lan.mjs <cdpPort> <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const [port = '9334', outDir = 'E:/tmp/mp-lan'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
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
const K = {
  ENTER: ['Enter', 'Enter', 13],
  ESC: ['Escape', 'Escape', 27],
  DOWN: ['ArrowDown', 'ArrowDown', 40],
  UP: ['ArrowUp', 'ArrowUp', 38],
  LEFT: ['ArrowLeft', 'ArrowLeft', 37],
  RIGHT: ['ArrowRight', 'ArrowRight', 39],
  W: ['KeyW', 'w', 87],
};
const key = (k, hold) => page.key(...k, hold);
const ev = (x) => page.ev(x);
const focus = () => ev(`document.querySelector('.fe-screen:not([hidden]) .is-focus')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 40) ?? null`);
const screen = () => ev(`__show.app.frontend.screen`);

// --- the menus: title, main, multiplayer, host on this network ---------------------------------
// from the top: the game's own start (the menus), whatever the window was showing
await page.send('Page.navigate', { url: 'http://127.0.0.1:5173/' });
await sleep(1500);
await page.waitFor(`!!window.__show?.app?.frontend?.intro`);
await ev(`__show.app.frontend.intro.skip?.(), __show.app.frontend._introDone?.(), 1`);
await sleep(800);
await key(K.ENTER);
await sleep(600);
await ev(`__show.app.graphics.choose('low'), 1`);
const mainItems = await ev(`[...document.querySelectorAll('section[data-screen=main] .fe-item b')].map((b) => b.textContent).join('|')`);
check('main menu has Multiplayer second', mainItems === 'Race|Multiplayer|Garage|Options|Credits|Quit', mainItems);
await key(K.DOWN);
await key(K.ENTER);
await sleep(700);
check('Multiplayer opens its screen', (await screen()) === 'online');
// the name: type it into the field
await key(K.ENTER); // the name row: into the field
await ev(`(() => { const i = document.querySelector('#fe-mp-name'); i.value = ''; return 1; })()`);
const engineWas = await ev(`__show.app.sim?.state`);
for (const ch of 'EWSAD') await page.key(`Key${ch}`, ch.toLowerCase(), ch.charCodeAt(0));
await page.send('Input.insertText', { text: 'JALOL' });
check('E, W, S, A, D in the field reach neither the menus nor the car', (await ev(`__show.app.sim?.state`)) === engineWas && (await ev(`document.activeElement?.id`)) === 'fe-mp-name');
const typed = await ev(`document.querySelector('#fe-mp-name').value`);
check('typing a name goes into the field, not to the game', typed === 'JALOL', typed);
check('typing did not start the engine or leave the screen', (await screen()) === 'online');
await key(K.ENTER); // saves the name, on to the next row
await shot('01-online');
const rows = await ev(`[...document.querySelectorAll('.fe-mp__list .fe-item b')].map((b) => b.textContent).join('|')`);
check('the four ways in are there (LAN in the Windows game)', rows === 'Your name|Host online|Join with a code|Host on this network|Join by address', rows);
// a bad code says why
await ev(`(() => { const i = document.querySelector('#fe-mp-code'); i.value = 'ABC'; return 1; })()`);
await ev(`__show.app.frontend.mp.submit(document.querySelector('#fe-mp-code')), 1`);
const err = await ev(`document.querySelector('#fe-mp-status').textContent`);
check('a short code is refused with a reason', /six letters/.test(err), err);
// host on this network
await ev(`__show.app.frontend._focus(3, false), 1`);
check('focus on Host on this network', /Host on this network/.test(await focus()));
await key(K.ENTER);
await page.waitFor(`__show.app.frontend.screen === 'lobby'`, 15000);
const label = await ev(`__show.app.frontend.mp.session.label`);
check('the lobby shows the address', /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(label), label);
await shot('02-lobby-alone');

// --- the bot joins -------------------------------------------------------------------------------
const bot = await Session.join('lan', { host: '127.0.0.1', port: 47800 }, { name: 'Aziz', car: 'aventador', paint: '#3fb21f' });
check('the bot joins the room', !!bot.me, bot.me);
await sleep(400);
const lobbyRows = await ev(`[...document.querySelectorAll('#fe-lb-list li')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')`);
check('the host lobby lists the bot', /AZIZ/.test(lobbyRows), lobbyRows);
bot.setReady(true);
await sleep(300);
// one lap (the host's setting, with the arrows)
await ev(`__show.app.frontend._focus(1, false), 1`); // Laps
for (let k = 0; k < 4; k++) await key(K.LEFT);
await sleep(300);
check('the host set one lap', (await ev(`__show.app.frontend.mp.session.settings.laps`)) === 1 && bot.settings.laps === 1, `bot sees ${bot.settings.laps}`);
await shot('03-lobby-two');

// --- the race --------------------------------------------------------------------------------------
const heard = { s: new Map(), t: {} };
let start = null;
bot.on('start', (m) => (start = m));
bot.on('race', (m) => {
  if (m.t === 's') {
    heard.s.set(m.c[0], (heard.s.get(m.c[0]) ?? 0) + 1);
    if (m.c[0] === 'p0') heard.host = m.c;
    return;
  }
  (heard.t[m.t] ??= []).push(m);
});
await ev(`__show.app.frontend._focus(3, false), 1`); // Start race
check('focus on Start race', /Start race/.test(await focus()), await focus());
await key(K.ENTER);
await sleep(300);
check('the bot hears the start', !!start, start && `seq ${start.seq}, ${start.field.length} cars`);
const mine = start.field.find((e) => e.id === bot.me);
bot.send({ t: 'loaded', seq: start.seq });
const loadT0 = Date.now();
await page.waitFor(`!!(__show.app.ride?.active && __show.app.ride.race && __show.app.ride.net)`, 180000);
console.log(`  the track loaded in ${((Date.now() - loadT0) / 1000).toFixed(1)} s`);
const T = JSON.parse(
  await ev(`(() => { const t = __show.app.ride.track, c = t.centre; return JSON.stringify({ slot: t.slots[${mine.slot}], startI: t.startI, n: c.count, step: c.step, x: [...c.x], z: [...c.z], nx: [...c.nx], nz: [...c.nz] }); })()`),
);
check('the race loads with the bot in its field', (await ev(`__show.app.ride.combat.field.filter((r) => r.human).map((r) => r.netId).join()`)) === bot.me);

// the bot's lap along the centre line: closed form, so where it is at any time is known
const A = 8;
const VMAX = 34;
const dist = (t) => (t <= 0 ? 0 : t < VMAX / A ? (A * t * t) / 2 : (VMAX * VMAX) / (2 * A) + VMAX * (t - VMAX / A));
const speed = (t) => (t <= 0 ? 0 : Math.min(VMAX, A * t));
const at = (s) => {
  const f = T.slot.i + s / T.step;
  const i0 = Math.floor(f);
  const u = f - i0;
  const a = ((i0 % T.n) + T.n) % T.n;
  const b = (a + 1) % T.n;
  const L = (p, q) => p + (q - p) * u;
  const x = L(T.x[a] + T.nx[a] * T.slot.off, T.x[b] + T.nx[b] * T.slot.off);
  const z = L(T.z[a] + T.nz[a] * T.slot.off, T.z[b] + T.nz[b] * T.slot.off);
  return { x, z };
};
const pose = (t) => {
  const s = dist(t);
  const p = at(s);
  const q = at(s + 2);
  const r = at(s - 2);
  return { ...p, h: Math.atan2(q.x - r.x, q.z - r.z), s };
};
const toLine = ((T.startI - T.slot.i + T.n) % T.n) * T.step;
const lapM = toLine + T.n * T.step;
let goAt = null;
let fired = false;
let finished = null;
let hBefore = null;
const tick = setInterval(() => {
  const now = bot.now();
  const lights = (heard.t.lights ?? []).find((m) => m.seq === start.seq);
  if (lights) goAt = lights.at[5];
  const t = goAt ? (now - goAt) / 1000 : 0;
  const p = pose(t);
  const p2 = pose(t + 0.05);
  const yr = (Math.atan2(Math.sin(p2.h - p.h), Math.cos(p2.h - p.h)) / 0.05) || 0;
  const done = p.s >= lapM;
  if (done && !finished) {
    finished = t;
    bot.send({ t: 'f', seq: start.seq, total: t, laps: [t] });
  }
  const prog = Math.round(-toLine / T.step + p.s / T.step);
  bot.sendCar([bot.me, Math.round(now), +p.x.toFixed(2), +p.z.toFixed(2), +p.h.toFixed(3), +speed(t).toFixed(2), 0, +yr.toFixed(3), 0, finished ? 2 : 0, 100, 0, 0, 0, prog, t < VMAX / A ? A : 0, 0, 0, 0, 0, 5200]);
  // a rocket at the host when the bot comes up behind it (round the lap)
  if (!fired && heard.host && t > 8) {
    const hx = heard.host[2] - p.x;
    const hz = heard.host[3] - p.z;
    if (Math.hypot(hx, hz) < 110 && hx * Math.sin(p.h) + hz * Math.cos(p.h) > 0) {
      fired = { t, d: Math.hypot(hx, hz) };
      bot.send({ t: 'fire', seq: start.seq, w: 'lochin', b: 0, id: `${bot.me}.1`, x: +p.x.toFixed(2), z: +p.z.toFixed(2), h: +p.h.toFixed(3), sp: speed(t), tg: 'p0' });
    }
  }
}, 1000 / 30);

// the lights: the host waits for both, the bot hears them
await page.waitFor(`!!__show.app.ride.net.lights`, 40000);
check('the host lights once both games are on the grid', !!(await ev(`__show.app.ride.net.lights`)));
await sleep(300);
check('the bot hears the lights', !!goAt);
await shot('04-grid-lights', 1500);
await page.waitFor(`__show.app.ride.race.state === 'go'`, 15000);
const goSkew = await ev(`__show.app.ride.race.goAt`);
check('both games go at the same instant', goSkew === goAt, `${goSkew} vs ${goAt}`);
// the host drives a little down the straight
await page.keyDown(...K.W);
await sleep(1400);
await shot('05-race-start', 0);
await sleep(1600);
await shot('05b-friend-ahead', 0);
await sleep(1000);
await page.keyUp(...K.W);
await page.key('KeyS', 's', 83, 1500); // and stops, near the line

// where the game draws the bot against where the bot is, at the same instant
const errs = [];
for (let k = 0; k < 40; k++) {
  const r = JSON.parse(await ev(`(() => { const r = __show.app.ride.combat.field.find((x) => x.netId === '${bot.me}'); return JSON.stringify([r._followed, r.x, r.z]); })()`));
  const t = (r[0] - goAt) / 1000;
  const p = pose(t);
  errs.push(Math.hypot(r[1] - p.x, r[2] - p.z));
  await sleep(150);
}
errs.sort((a, b) => a - b);
const avg = errs.reduce((a, b) => a + b, 0) / errs.length;
check('the bot is drawn where it is (dead reckoning)', errs[Math.floor(errs.length * 0.9)] < 1.5, `mean ${avg.toFixed(2)} m, 90% ${errs[Math.floor(errs.length * 0.9)].toFixed(2)} m, max ${errs.at(-1).toFixed(2)} m`);
const tag = JSON.parse(await ev(`(() => { const t = document.querySelector('.net-tag'); if (!t) return 'null'; const r = t.getBoundingClientRect(); return JSON.stringify({ name: t.firstChild.textContent, shown: t.style.display !== 'none', opacity: t.style.opacity, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) }); })()`));
check("the bot's name floats over its car", tag?.name === 'AZIZ', JSON.stringify(tag));
const ids = [...heard.s.keys()].sort();
check("the bot hears the host's car and the AI", ids.includes('p0') && ids.filter((i) => /^a\d$/.test(i)).length === 6, ids.join(','));
hBefore = await ev(`Math.round(__show.app.ride.combat.player.health)`);

// the lap: the bot comes round and fires at the host from behind
const lapEnd = Date.now() + 75000;
const lapErrs = [];
while (!finished && Date.now() < lapEnd) {
  const r = JSON.parse(await ev(`(() => { const r = __show.app.ride.combat.field.find((x) => x.netId === '${bot.me}'); return JSON.stringify([r._followed, r.x, r.z, r.vehicle.yawRate]); })()`));
  const p = pose((r[0] - goAt) / 1000);
  lapErrs.push([Math.hypot(r[1] - p.x, r[2] - p.z), Math.abs(r[3])]);
  await sleep(250);
}
const bends = lapErrs.filter(([, yr]) => yr > 0.15).map(([e]) => e).sort((a, b) => a - b);
const all = lapErrs.map(([e]) => e).sort((a, b) => a - b);
console.log(`  dead reckoning over the lap: ${all.length} samples, 90% ${all[Math.floor(all.length * 0.9)]?.toFixed(2)} m, max ${all.at(-1)?.toFixed(2)} m; in bends (${bends.length}): 90% ${bends[Math.floor(bends.length * 0.9)]?.toFixed(2)} m, max ${bends.at(-1)?.toFixed(2)} m`);
check('the bot is drawn where it is through the bends', (bends[Math.floor(bends.length * 0.9)] ?? 0) < 1.5);
check('the bot finishes its lap', !!finished, finished && `${finished.toFixed(2)} s`);
const fireEnd = Date.now() + 30000;
while (!fired && Date.now() < fireEnd) await sleep(300);
check('the bot fired a rocket at the host', !!fired, fired && `from ${fired.d.toFixed(0)} m at ${fired.t.toFixed(1)} s`);
await sleep(3500);
const hAfter = await ev(`Math.round(__show.app.ride.combat.player.health)`);
const x = (heard.t.x ?? []).filter((m) => m.s === `${bot.me}.1.0`);
const h = (heard.t.h ?? []).filter((m) => m.from === bot.me);
check("the bot's rocket ended once, in the host's game", x.length === 1, x.map((m) => `${m.c ?? 'none'} at ${m.x},${m.z}`).join('; '));
check('the host took the damage and said so', hAfter < hBefore && h.length >= 1, `${hBefore} → ${hAfter}, reports ${h.map((m) => `${m.kind} ${m.dmg}${m.bl ? ` ${m.bl}` : ''}`).join(', ')}`);
console.log('  events the bot heard:', Object.entries(heard.t).map(([k, v]) => `${k}×${v.length}`).join(' '));
check('the host saw the bot finish (the end countdown)', !!(heard.t.end ?? []).length && !!(await ev(`__show.app.ride._endAt`)));
await shot('06-after-lap', 200);

// the host ends the race: everyone's standings
await ev(`__show.app.ride.net.end(), 1`);
await page.waitFor(`__show.app.frontend.screen === 'results'`, 8000);
await sleep(300);
check('the bot hears the race is over', !!(heard.t.over ?? []).length);
const res = await ev(`[...document.querySelectorAll('#fe-res-table tbody tr')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 3).join(' | ')`);
check('the standings have the bot first, as a friend', /^1AZIZ/.test(res) && /FRIEND/.test(await ev(`getComputedStyle(document.querySelector('#fe-res-table tr.is-friend td:nth-child(2)'), '::after').content`)), res);
check('the host did not finish (DNF)', /DNF/.test(await ev(`document.querySelector('#fe-res-hero').textContent`)));
await shot('07-results', 400);
check('Back to the room is the only way on', (await focus()) === 'Back to the room', await focus());
await key(K.ENTER);
await page.waitFor(`__show.app.frontend.screen === 'lobby' && !__show.app.ride?.active`, 15000);
await sleep(400);
check('back in the room after the race', (await ev(`__show.app.frontend.mp.session.state`)) === 'lobby' && bot.state === 'lobby');
await shot('08-lobby-after', 300);
clearInterval(tick);

// a second race from the lobby, then the host leaves it (the race ends for the bot)
start = null;
heard.t = {};
await ev(`__show.app.frontend._focus(3, false), 1`);
await key(K.ENTER);
await page.waitFor(`!!(__show.app.ride?.active && __show.app.ride.net && __show.app.ride.race)`, 40000);
check('a second race starts in the same room', !!start && start.seq === 2, start && `seq ${start.seq}`);
check('the bot is on the grid again', (await ev(`__show.app.ride.combat.field.filter((r) => r.human && r.root.visible).length`)) === 1);
await key(K.ESC);
await sleep(400);
check('Esc in a room race: a menu, the race runs on', (await screen()) === 'pause' && !(await ev(`__show.app.ride.paused`)) && (await ev(`document.querySelector('section[data-screen=pause] [data-act=restart]').hidden`)));
await shot('09-race-menu', 200);
await ev(`__show.app.frontend._activate(document.querySelector('section[data-screen=pause] [data-act=leave]')), 1`);
await page.waitFor(`__show.app.frontend.screen === 'lobby'`, 15000);
await sleep(500);
check('the host leaving the race ends it for the bot', !!(heard.t.over ?? []).length);

// the bot leaves; the host closes the room
bot.leave();
await sleep(900);
check('the room sees the bot go', (await ev(`__show.app.frontend.mp.session.list().length`)) === 1);
await key(K.ESC);
await sleep(200);
const warn = await ev(`document.querySelector('#fe-lb-status').textContent`);
check('one Esc only warns', (await screen()) === 'lobby' && /again/.test(warn), warn);
await key(K.ESC);
await sleep(600);
check('two Esc close the room', (await screen()) === 'online' && !(await ev(`!!__show.app.frontend.mp.session`)));
await shot('10-online-after', 200);
const logs = page.logs.filter((l) => !/DevTools|Autofill|deprecat/i.test(l));
check('no errors in the game', logs.length === 0, logs.slice(-6).join(' || '));
console.log(failed ? `${failed} FAILED` : 'all passed');
page.close();
process.exit(failed ? 1 : 0);
