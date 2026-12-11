// The multiplayer screens and the results at the sizes the game really opens at: it starts
// maximized, so the page is the screen less the taskbar and the title bar (1366x768 at 125 % is
// about 1093x546; the program's smallest window is 1024x570). On each: nothing past the edges or
// the key hints, nothing on top of anything else, no list that has to scroll.
//   node tools/test/mp-layout.mjs <cdpPort> <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { connect } from './cdp.mjs';

const [port = '9334', outDir = 'E:/tmp/mp-layout'] = process.argv.slice(2);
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
const SIZES = [
  [1024, 570],
  [1093, 546],
  [1280, 650],
  [1536, 786],
  [1920, 1009],
];

// in the page: the boxes, whether any two meet, whether any runs past the edges or into the hints
const LAYOUT = `(sels, scroller) => {
  const vw = innerWidth, vh = innerHeight;
  const box = (s) => { const e = document.querySelector(s); if (!e || e.hidden || !e.offsetParent && getComputedStyle(e).position !== 'fixed') return null; const r = e.getBoundingClientRect(); return r.width && r.height ? { s, l: r.left, t: r.top, r: r.right, b: r.bottom } : null; };
  const boxes = sels.map(box).filter(Boolean);
  const hints = box('#fe-hints');
  const bad = [];
  for (const b of boxes) {
    if (b.l < -1 || b.t < -1 || b.r > vw + 1 || b.b > vh + 1) bad.push(b.s + ' past the edge');
    if (hints && b.b > hints.t - 2 && b.r > hints.l && b.l < hints.r) bad.push(b.s + ' into the hints');
  }
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], c = boxes[j];
      if (a.l < c.r - 1 && c.l < a.r - 1 && a.t < c.b - 1 && c.t < a.b - 1) bad.push(a.s + ' on ' + c.s);
    }
  for (const s of scroller ?? []) { const e = document.querySelector(s); if (e && e.scrollHeight > e.clientHeight + 1) bad.push(s + ' scrolls ' + (e.scrollHeight - e.clientHeight) + ' px'); }
  return JSON.stringify(bad);
}`;
const layout = async (sels, scroller) => JSON.parse(await ev(`(${LAYOUT})(${JSON.stringify(sels)}, ${JSON.stringify(scroller)})`));

// --- from the top ------------------------------------------------------------------------------------
await page.send('Page.navigate', { url: 'http://127.0.0.1:5173/' });
await sleep(1500);
await page.waitFor(`!!window.__show?.app?.frontend?.intro`);
await ev(`__show.app.frontend.intro.skip?.(), __show.app.frontend._introDone?.(), 1`);
await sleep(800);
await page.key('Enter', 'Enter', 13);
await sleep(600);
await ev(`__show.app.graphics.choose('low'), 1`);
await ev(`__show.app.frontend._activate(document.querySelector('section[data-screen=main] [data-act=multiplayer]')), 1`);
await sleep(600);
const host = await Session.host('lan', { name: 'Bekzod', car: 'concept-gt', paint: '#b3121d' });
host.set({ laps: 3, ai: true });

const ROWS = [
  ['BEKZOD', 'Khronos Concept GT', 61.234, 60.1, { human: true }],
  ['KALXAT', 'Khronos Concept GT', 87.385, 62.4, { projected: true }],
  ['JALOL', 'BMW M4 Coupé', 88.902, 61.7, { isPlayer: true }],
  ['ARSLON', 'Lamborghini Aventador SVJ', 91.365, 63.9, {}],
  ['SHER', 'Lamborghini Aventador SVJ', 92.1, 64.2, {}],
  ['BURGUT', 'BMW M4 Coupé', 95.4, 65.0, {}],
  ['LOCHIN', 'Nexia 2', 99.9, 66.1, {}],
  ['QOPLON', 'Khronos Concept GT', 101.2, 67.3, {}],
].map(([name, car, time, bestLap, x], k) => ({ place: k + 1, name, car, time, bestLap, ...x }));
const RES = ['.fe-results .fe-head', '#fe-res-hero', '#fe-res-table', 'section[data-screen=results] .fe-list--row'];

for (const [w, h] of SIZES) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  const tag = `${w}x${h}`;
  // the main menu: every line under a focused item whole, the list clear of the hints
  await ev(`__show.app.frontend._show('main'), 1`);
  const cut = [];
  const n = await ev(`__show.app.frontend._items().length`);
  for (let k = 0; k < n; k++) {
    await ev(`__show.app.frontend._focus(${k}, false), 1`);
    await sleep(320);
    const c = await ev(`(() => { const sm = __show.app.frontend._items()[${k}].querySelector('small'); return sm && sm.scrollHeight > sm.clientHeight + 1 ? sm.textContent : ''; })()`);
    if (c) cut.push(c);
  }
  let bad = await layout(['section[data-screen=main] .fe-mark', 'section[data-screen=main] .fe-list']);
  check(`${tag} the main menu`, !bad.length && !cut.length, [...bad, ...cut.map((c) => `cut: ${c}`)].join('; '));
  await page.shot(join(outDir, `${tag}-main.png`));
  // the way in
  await ev(`__show.app.frontend._show('online'), __show.app.frontend._focus(1, false), 1`);
  await sleep(500);
  bad = await layout(['section[data-screen=online] .fe-head', '.fe-mp__list', '.fe-mp__side', '#fe-mp-status'], ['.fe-mp__body']);
  check(`${tag} the way in`, !bad.length, bad.join('; '));
  await page.shot(join(outDir, `${tag}-online.png`));
  // a friend's room (the game joins the room in this script)
  await ev(`__show.app.frontend.mp.join('lan', { host: '127.0.0.1', port: ${host.lan.port} }), 1`);
  await page.waitFor(`__show.app.frontend.screen === 'lobby'`, 8000);
  await sleep(600);
  const LOBBY = ['section[data-screen=lobby] .fe-head', '.fe-lobby__drivers', '.fe-lobby__set', '#fe-lb-acts', '#fe-lb-status'];
  bad = await layout(LOBBY, ['.fe-lobby__drivers']);
  check(`${tag} the room, as a friend`, !bad.length, bad.join('; '));
  await page.shot(join(outDir, `${tag}-lobby-guest.png`));
  await ev(`__show.app.frontend.mp.leave(), 1`);
  await page.waitFor(`__show.app.frontend.screen === 'online'`, 5000);
  // my room
  await ev(`__show.app.frontend.mp.host('lan'), 1`);
  await page.waitFor(`__show.app.frontend.screen === 'lobby'`, 8000);
  await sleep(600);
  bad = await layout(LOBBY, ['.fe-lobby__drivers']);
  check(`${tag} the room, as its host`, !bad.length, bad.join('; '));
  await page.shot(join(outDir, `${tag}-lobby-host.png`));
  await ev(`__show.app.frontend.mp.leave(), 1`);
  await page.waitFor(`__show.app.frontend.screen === 'online'`, 5000);
  // the results: a room's (a DNF), then a race alone (a place, a record)
  const ev1 = { track: 'port', kind: 'Combat Race', rivals: true };
  await ev(`__show.app.frontend.results(${JSON.stringify({ event: ev1, rows: ROWS.map((r) => (r.isPlayer ? { ...r, dnf: true } : r)), net: { host: false, over: true } })}), 1`);
  await sleep(600);
  bad = await layout(RES);
  check(`${tag} the results of a room race`, !bad.length, bad.join('; '));
  await page.shot(join(outDir, `${tag}-results-room.png`));
  await ev(`__show.app.frontend.results(${JSON.stringify({ event: ev1, rows: ROWS.map((r) => ({ ...r, human: false })), recordPlace: true, recordTime: true })}), 1`);
  await sleep(600);
  bad = await layout(RES);
  check(`${tag} the results of a race alone`, !bad.length, bad.join('; '));
  await page.shot(join(outDir, `${tag}-results-alone.png`));
  await ev(`__show.app.frontend._quietHud?.(false), __show.app.frontend._show('online'), 1`);
}

host.leave();
await page.send('Emulation.clearDeviceMetricsOverride', {});
const logs = page.logs.filter((l) => !/DevTools|Autofill|deprecat/i.test(l));
check('no errors in the game', logs.length === 0, logs.slice(-6).join(' || '));
console.log(failed ? `${failed} FAILED` : 'all passed');
page.close();
await sleep(300);
process.exit(failed ? 1 : 0);
