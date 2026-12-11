// Multiplayer in the packaged game: the switchboard and the beacon in the program (lan.cjs and
// ws inside the archive), the preload's bridge, the matchmaking server from the app:// page.
// A bot in this script joins the exe's room on this network, then hosts one the exe finds in
// its list; the exe opens an online room and gets a code. The built game has no test handle
// (window.__show is the dev server's), so this goes by the keys, clicks and the page's text.
//   "desktop/release/win-unpacked/Car Show.exe" --remote-debugging-port=9335
//   node tools/test/exe-mp.mjs 9335 <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { connect } from './cdp.mjs';

const [port = '9335', outDir = 'E:/tmp/exe-mp'] = process.argv.slice(2);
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
const ev = (x) => page.ev(x);
let failed = 0;
const check = (what, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `  (${detail})` : ''}`);
  if (!ok) failed++;
};
const shot = async (name, wait = 400) => {
  await sleep(wait);
  await page.shot(join(outDir, `${name}.png`));
  console.log('  shot', name);
};
const screen = () => ev(`[...document.querySelectorAll('.fe-screen')].filter((s) => !s.hidden).map((s) => s.dataset.screen).join()`);
const click = (sel) => ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}); if (!b) return 'none'; b.click(); return 'ok'; })()`);
const text = (sel) => ev(`document.querySelector(${JSON.stringify(sel)})?.textContent ?? ''`);
const until = async (expr, ms) => page.waitFor(expr, ms).then(() => true, () => false);

// from the program's start: its own page, the intro, the title, the main menu
await page.send('Page.navigate', { url: 'app://game/index.html' });
await sleep(1500);
await until(`document.readyState === 'complete' && !!document.querySelector('section[data-screen=main]')`, 60000);
await sleep(2500);
await page.key('Space', ' ', 32);
await sleep(1500);
if ((await screen()) === 'title') await page.key('Enter', 'Enter', 13);
await until(`!document.querySelector('section[data-screen=main]').hidden`, 10000);
await sleep(600);
const items = await ev(`[...document.querySelectorAll('section[data-screen=main] .fe-item b')].map((b) => b.textContent).join('|')`);
check('the main menu has Multiplayer', items === 'Race|Multiplayer|Garage|Options|Credits|Quit', items);
await click('section[data-screen=main] [data-act=multiplayer]');
await sleep(700);
check('Multiplayer opens, with rooms on this network', (await screen()) === 'online' && (await ev(`!!window.carshowLan && !!document.querySelector('[data-mp=host-lan]')`)) === true, await screen());

// the exe's room on this network; the bot joins it
await click('[data-mp=host-lan]');
await until(`!document.querySelector('section[data-screen=lobby]').hidden`, 15000);
const label = await text('#fe-lb-code');
const m = /^(\d+\.\d+\.\d+\.\d+)(?::(\d+))?$/.exec(label);
check('the exe opens a room on this network (its switchboard)', (await screen()) === 'lobby' && !!m, `${label}; ${await text('#fe-lb-status')}`);
const lanPort = m ? Number(m[2] ?? 47800) : 47800;
const bot = await Session.join('lan', { host: '127.0.0.1', port: lanPort }, { name: 'Aziz', car: 'aventador', paint: '#3fb21f' }).catch((e) => e);
await sleep(700);
check('a friend joins the exe room', bot?.me === 'p1' && /AZIZ/.test(await text('#fe-lb-list')), bot?.message ?? bot?.me);
await shot('01-exe-lan-lobby');
bot?.leave?.();
await sleep(600);
check('the room sees the friend go', !/AZIZ/.test(await text('#fe-lb-list')));
await click('#fe-lb-acts [data-mp=leave]');
await until(`!document.querySelector('section[data-screen=online]').hidden`, 5000);

// a room the bot opens: the exe's list finds it (the beacon), a click joins it
const host = await Session.host('lan', { name: 'Bekzod', car: 'concept-gt', paint: '#b3121d' });
const seen = await until(`/BEKZOD'S ROOM/.test(document.querySelector('#fe-mp-rooms').textContent)`, 8000);
check('the exe finds a room on this network', seen, await text('#fe-mp-rooms'));
await shot('02-exe-rooms');
if (seen) {
  await click('.fe-mp__room');
  await until(`!document.querySelector('section[data-screen=lobby]').hidden`, 10000);
  await sleep(400);
  check('a click on the room joins it', (await screen()) === 'lobby' && host.list().length === 2);
}
host.leave();
await until(`!document.querySelector('section[data-screen=online]').hidden`, 8000);
await sleep(300);
check('the host closing the room sends the exe back, with why', /closed/.test(await text('#fe-mp-status')), await text('#fe-mp-status'));

// an online room from the app:// page
await click('[data-mp=host-online]');
await until(`!document.querySelector('section[data-screen=lobby]').hidden || /could not|not answering|failed/i.test(document.querySelector('#fe-mp-status').textContent)`, 30000);
const code = await text('#fe-lb-code');
check('the exe opens an online room (a code from the matchmaking server)', (await screen()) === 'lobby' && /^[A-HJ-NP-Z2-9]{3}·[A-HJ-NP-Z2-9]{3}$/.test(code), code || (await text('#fe-mp-status')));
await shot('03-exe-online-lobby');
await click('#fe-lb-acts [data-mp=leave]');
await sleep(800);
check('the room closes', (await screen()) === 'online');
const logs = page.logs.filter((l) => !/DevTools|Autofill|deprecat/i.test(l));
check('no errors in the game', logs.length === 0, logs.slice(-6).join(' || '));
console.log(failed ? `${failed} FAILED` : 'all passed');
page.close();
await sleep(300);
process.exit(failed ? 1 : 0);
