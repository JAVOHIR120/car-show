// Online rooms end to end, over the public matchmaking server and WebRTC: the game in a window,
// and a friend in a small window of its own (tools/test/mp-bot.html, the same session code).
// A: the game hosts through its menus; the bot joins by the code, readies, drives a lap, fires
//    at the host, finishes; the results; back in the room; the host closes it.
// B: the bot hosts; the game types the code (small letters and a space), joins, readies, takes
//    the bot's race to the lights and the end, comes back to the room; the bot closes the room.
//   node tools/test/mp-online.mjs <cdpPort> <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const [port = '9334', outDir = 'E:/tmp/mp-online'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port), { match: (t) => !t.url.includes('mp-bot') });
const sleep = page.sleep;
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
const K = { ENTER: ['Enter', 'Enter', 13], ESC: ['Escape', 'Escape', 27], LEFT: ['ArrowLeft', 'ArrowLeft', 37], W: ['KeyW', 'w', 87] };
const key = (k, hold) => page.key(...k, hold);
const ev = (x) => page.ev(x);
const screen = () => ev(`__show.app.frontend.screen`);
const focusAct = (sel) => ev(`(() => { const fe = __show.app.frontend; fe._focus(fe._items().findIndex((b) => b.matches('${sel}')), false); return 1; })()`);
const done = async () => {
  console.log(failed ? `${failed} FAILED` : 'all passed');
  await bot?.ev(`bot.s?.leave?.(), window.close(), 1`).catch(() => {});
  page.close();
  await sleep(300);
  process.exit(failed ? 1 : 0);
};
let bot = null;

// --- A: the game hosts ---------------------------------------------------------------------------------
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
await ev(`(() => { const i = document.querySelector('#fe-mp-name'); i.value = ''; i.focus(); return 1; })()`);
await page.send('Input.insertText', { text: 'Jalol' });
await key(K.ENTER);
await focusAct('[data-mp=host-online]');
const t0 = Date.now();
await key(K.ENTER);
await sleep(300);
const busy = await ev(`document.querySelector('#fe-mp-status').textContent`);
await page.waitFor(`__show.app.frontend.screen === 'lobby' || /fail|could not|not answering|matchmaking/i.test(document.querySelector('#fe-mp-status').textContent)`, 30000).catch(() => {});
if ((await screen()) !== 'lobby') {
  check('the game opens a room on the matchmaking server', false, await ev(`document.querySelector('#fe-mp-status').textContent`));
  await done();
}
const code = await ev(`__show.app.frontend.mp.session.code`);
const shown = await ev(`document.querySelector('#fe-lb-code').textContent`);
check('the game opens a room on the matchmaking server', /^[A-HJ-NP-Z2-9]{6}$/.test(code) && shown === `${code.slice(0, 3)}·${code.slice(3)}`, `${shown} in ${Date.now() - t0} ms; "${busy}" while waiting`);
await shot('01-host-lobby');

// the friend's window, beside the game's
await ev(`window.open('http://127.0.0.1:5173/tools/test/mp-bot.html', 'mpbot', 'left=990,top=0,width=430,height=380'), 1`);
bot = await connect(Number(port), { match: (t) => t.url.includes('mp-bot.html') });
await bot.waitFor(`window.bot?.ready === true`, 30000);
await bot.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
let t1 = Date.now();
const me = await bot.ev(`bot.join(${JSON.stringify(code)}, { name: 'Aziz', car: 'aventador', paint: '#3fb21f' })`);
check('the friend joins by the code', me === 'p1', `${me} in ${Date.now() - t1} ms`);
if (me !== 'p1') await done();
await sleep(2500);
const link = JSON.parse(
  await bot.ev(`(async () => {
    const l = bot.s.link, pc = l.r?.peerConnection;
    let pair = null;
    if (pc) for (const [, s] of await pc.getStats()) if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s;
    let local = null;
    if (pair) for (const [, s] of await pc.getStats()) if (s.id === pair.localCandidateId) local = s.candidateType + ' ' + (s.protocol ?? '');
    return JSON.stringify({ r: !!l.r?.open, f: !!l.f?.open, rtt: pair?.currentRoundTripTime, local });
  })()`),
);
check('both channels are open (in order, and fast unordered)', link.r && link.f, JSON.stringify(link));
const lobbyRows = await ev(`[...document.querySelectorAll('#fe-lb-list li')].map((l) => l.textContent.replace(/\\s+/g, ' ').trim()).join(' | ')`);
check('the host lobby lists the friend, with a ping', /AZIZ.*\d+ ms/.test(lobbyRows), lobbyRows);
await bot.ev(`bot.s.setReady(true), 1`);
await focusAct('[data-key=laps]');
for (let k = 0; k < 4; k++) await key(K.LEFT);
await sleep(600);
check('the friend sees the settings and the host sees Ready', (await bot.ev(`bot.s.settings.laps`)) === 1 && (await ev(`__show.app.frontend.mp.session.player('p1').ready`)) === true);
await shot('02-host-lobby-two');

// the race
await focusAct('[data-mp=start]');
await key(K.ENTER);
await page.waitFor(`!!(__show.app.ride?.active && __show.app.ride.race && __show.app.ride.net)`, 120000);
const start = JSON.parse(await bot.ev(`JSON.stringify(bot.start)`));
check('the friend hears the start', start?.seq === 1 && start.field.length === 8);
const slot = start.field.find((e) => e.id === 'p1').slot;
const T = await ev(`(() => { const t = __show.app.ride.track, c = t.centre; return JSON.stringify({ slot: t.slots[${slot}], startI: t.startI, n: c.count, step: c.step, x: [...c.x], z: [...c.z], nx: [...c.nx], nz: [...c.nz] }); })()`);
await bot.ev(`bot.drive(${T}), 1`);
await page.waitFor(`!!__show.app.ride.net.lights`, 40000);
check('the host lights once both games are on the grid', true);
await page.waitFor(`__show.app.ride.race.state === 'go'`, 15000);
const goAt = await ev(`__show.app.ride.race.goAt`);
check('both go at the same instant', goAt === (await bot.ev(`bot.goAt`)));
await page.keyDown(...K.W);
await sleep(2500);
await shot('03-race', 0);
await page.keyUp(...K.W);
await page.key('KeyS', 's', 83, 1500);
// where the game draws the friend against where the friend is
const errs = [];
for (let k = 0; k < 40; k++) {
  const [tf, x, z] = JSON.parse(await ev(`(() => { const r = __show.app.ride.combat.field.find((c) => c.netId === 'p1'); return JSON.stringify([r._followed, r.x, r.z]); })()`));
  const p = JSON.parse(await bot.ev(`JSON.stringify(bot.pose(${(tf - goAt) / 1000}))`));
  errs.push(Math.hypot(x - p.x, z - p.z));
  await sleep(150);
}
errs.sort((a, b) => a - b);
check('the friend is drawn where it is', errs[Math.floor(errs.length * 0.9)] < 1.5, `90% ${errs[Math.floor(errs.length * 0.9)].toFixed(2)} m, max ${errs.at(-1).toFixed(2)} m`);
const h0 = await bot.ev(`bot.heard.s.p0 ?? 0`);
const s0 = await bot.ev(`bot.sent`);
await sleep(3000);
const rate = ((await bot.ev(`bot.heard.s.p0 ?? 0`)) - h0) / 3;
const sentRate = ((await bot.ev(`bot.sent`)) - s0) / 3;
check('the world reaches the friend about thirty times a second', rate > 24, `host car ${rate.toFixed(1)}/s, the friend sends ${sentRate.toFixed(1)}/s`);
const hBefore = await ev(`Math.round(__show.app.ride.combat.player.health)`);
const lapEnd = Date.now() + 80000;
while (!(await bot.ev(`bot.finished`)) && Date.now() < lapEnd) await sleep(500);
const finished = await bot.ev(`bot.finished`);
check('the friend finishes its lap', !!finished, finished && `${Number(finished).toFixed(2)} s`);
const fireEnd = Date.now() + 30000;
while (!(await bot.ev(`!!bot.fired`)) && Date.now() < fireEnd) await sleep(300);
await sleep(3500);
const hAfter = await ev(`Math.round(__show.app.ride.combat.player.health)`);
const heardT = JSON.parse(await bot.ev(`JSON.stringify(bot.heard.t)`));
const x = (heardT.x ?? []).filter((m) => m.s === 'p1.1.0');
const h = (heardT.h ?? []).filter((m) => m.from === 'p1');
check("the friend's rocket ends once and hurts the host", x.length === 1 && hAfter < hBefore && h.length >= 1, `${x.map((m) => m.c ?? 'none').join()}; ${hBefore} → ${hAfter}; reports ${h.map((m) => `${m.kind} ${m.dmg}`).join(', ')}`);
await ev(`__show.app.ride.net.end(), 1`);
await page.waitFor(`__show.app.frontend.screen === 'results'`, 8000);
await sleep(300);
const res = await ev(`[...document.querySelectorAll('#fe-res-table tbody tr')].map((r) => r.textContent.replace(/\\s+/g, ' ').trim()).slice(0, 2).join(' | ')`);
check('the results have the friend first', /^1AZIZ/.test(res), res);
await shot('04-results');
await bot.ev(`bot.stop(), 1`);
await ev(`__show.app.frontend._activate(document.querySelector('section[data-screen=results] [data-act=continue]')), 1`);
await page.waitFor(`__show.app.frontend.screen === 'lobby' && !__show.app.ride?.active`, 15000);
await sleep(500);
check('back in the room, both', (await ev(`__show.app.frontend.mp.session.state`)) === 'lobby' && (await bot.ev(`bot.s.state`)) === 'lobby');
await ev(`__show.app.frontend.mp.leave(), 1`);
await sleep(1500);
check('the host closing the room sends the friend back, with why', /closed/.test(await bot.ev(`bot.closed ?? ''`)), await bot.ev(`bot.closed`));

// --- B: the friend hosts, the game joins by the code ---------------------------------------------------
await bot.ev(`location.reload(), 1`).catch(() => {});
await sleep(1500);
bot.close();
bot = await connect(Number(port), { match: (t) => t.url.includes('mp-bot.html') });
await bot.waitFor(`window.bot?.ready === true`, 30000);
await bot.send('Page.setWebLifecycleState', { state: 'active' }).catch(() => {});
const code2 = await bot.ev(`bot.host({ name: 'Bekzod', car: 'concept-gt', paint: '#b3121d' })`);
check('the friend opens a room', /^[A-HJ-NP-Z2-9]{6}$/.test(code2), code2);
await bot.ev(`bot.s.set({ laps: 1, ai: true }), 1`);
await page.waitFor(`__show.app.frontend.screen === 'online'`, 5000);
await focusAct('[data-mp=join-online]');
await key(K.ENTER); // into the code field
await ev(`(() => { const i = document.querySelector('#fe-mp-code'); i.value = ''; i.focus(); return 1; })()`);
await page.send('Input.insertText', { text: `${code2.slice(0, 3).toLowerCase()} ${code2.slice(3).toLowerCase()}` });
const typed = await ev(`document.querySelector('#fe-mp-code').value`);
check('the code field shows what is typed as a code', typed === `${code2.slice(0, 3)}·${code2.slice(3)}`, typed);
await shot('05-typed-code', 200);
t1 = Date.now();
await key(K.ENTER);
await page.waitFor(`__show.app.frontend.screen === 'lobby'`, 30000).catch(() => {});
check('the game joins the room by the code', (await screen()) === 'lobby' && (await ev(`__show.app.frontend.mp.session.me`)) === 'p1', `${Date.now() - t1} ms; ${await ev(`document.querySelector('#fe-mp-status').textContent`)}`);
if ((await screen()) !== 'lobby') await done();
await focusAct('[data-mp=ready]');
await key(K.ENTER);
await sleep(800);
check('Ready reaches the host', (await bot.ev(`bot.s.player('p1').ready`)) === true);
await shot('06-guest-lobby');
const st = JSON.parse(await bot.ev(`JSON.stringify(bot.s.start())`));
await page.waitFor(`!!(__show.app.ride?.active && __show.app.ride.net && __show.app.ride.race)`, 120000);
await bot.waitFor(`(bot.heard.t.loaded ?? []).some((m) => m.car === 'p1')`, 30000);
check('the game says it is on the grid', true);
const lights = JSON.parse(await bot.ev(`(() => { const b = bot.s.now() + 1500; const at = [0, 1, 2, 3, 4].map((k) => b + k * 1000).concat(b + 5200); bot.s.send({ t: 'lights', seq: ${st.seq}, at }); return JSON.stringify(at); })()`));
await page.waitFor(`__show.app.ride.race.state === 'go'`, 15000);
check('the game goes at the host instant', (await ev(`__show.app.ride.race.goAt`)) === lights[5]);
await page.keyDown(...K.W);
await sleep(2000);
await shot('07-guest-race', 0);
await page.keyUp(...K.W);
const fromGame = await bot.ev(`bot.heard.s.p1 ?? 0`);
check("the game's car reaches the host", fromGame > 60, `${fromGame} snapshots`);
await bot.ev(`bot.s.send({ t: 'f', seq: ${st.seq}, car: 'p0', total: 61.2, laps: [61.2] }), bot.s.send({ t: 'over', seq: ${st.seq} }), bot.s.raceDone(), 1`);
await page.waitFor(`__show.app.frontend.screen === 'results'`, 8000);
check('the host ends the race: the results', true);
await ev(`__show.app.frontend._activate(document.querySelector('section[data-screen=results] [data-act=continue]')), 1`);
await page.waitFor(`__show.app.frontend.screen === 'lobby' && !__show.app.ride?.active`, 15000);
await sleep(800);
check('back in the room; the host sees it', (await bot.ev(`bot.s.player('p1').at`)) === 'lobby');
await bot.ev(`bot.s.leave(), 1`);
await page.waitFor(`__show.app.frontend.screen === 'online'`, 8000).catch(() => {});
const why = await ev(`document.querySelector('#fe-mp-status').textContent`);
check('the host closing the room sends the game back, with why', (await screen()) === 'online' && /closed/.test(why), why);
await shot('08-closed', 200);
const logs = page.logs.filter((l) => !/DevTools|Autofill|deprecat/i.test(l));
check('no errors in the game', logs.length === 0, logs.slice(-6).join(' || '));
const botLogs = bot.logs.filter((l) => !/DevTools|Autofill|deprecat/i.test(l));
check('no errors in the friend', botLogs.length === 0, botLogs.slice(-6).join(' || '));
await done();
