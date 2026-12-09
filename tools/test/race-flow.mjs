// Play the race path through the menus: the loading screen, the grid, driving, pause, a finish
// (the last lap's line moved up to the car), the results, back to the menus; then a Time Attack
// and Quit to menu from the pause screen.
//   node tools/test/race-flow.mjs <port> <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const [port, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port));
const state = () =>
  page.ev(`JSON.stringify({
    screen: __show.app.frontend?.screen ?? null,
    race: __show.app.ride?.race?.state ?? null,
    paused: !!__show.app.ride?.paused,
    audio: __show.app.audio?.ctx?.state ?? null,
    loader: !document.getElementById('loader').classList.contains('is-hidden'),
    focus: [...document.querySelectorAll('.fe .is-focus')].filter((e) => e.offsetParent).map((e) => e.textContent.replace(/\\s+/g, ' ').trim().slice(0, 30)),
  })`);
const shot = async (name, wait = 600) => {
  await page.sleep(wait);
  await page.shot(join(outDir, `${name}.png`));
  console.log('shot', name, await state());
};
const K = {
  ENTER: ['Enter', 'Enter', 13],
  ESC: ['Escape', 'Escape', 27],
  DOWN: ['ArrowDown', 'ArrowDown', 40],
  RIGHT: ['ArrowRight', 'ArrowRight', 39],
  W: ['KeyW', 'w', 87],
};
const key = (k, hold) => page.key(...K[k], hold);
const forceFinish = () =>
  page.ev(`(() => {
    const ride = __show.app.ride, r = ride.race, n = ride.track.centre.count;
    r.lapTimes = [71.412, 69.807]; r.lap = 2; r.lapStart = r.time - 68.93; r.progress = 3 * n - 1;
    return r.state;
  })()`);

await page.waitFor(`window.__show?.app?.frontend?.intro?.done`, 60000);
await page.sleep(800);
await key('ENTER'); // title → main
await page.sleep(500);
await key('ENTER'); // Race → events
await page.sleep(900);
await key('ENTER'); // Combat Race
await shot('01-loading', 900);
await page.waitFor(`__show.app.ride?.race && document.getElementById('loader').classList.contains('is-hidden')`, 120000);
await shot('02-grid', 1500);
await page.waitFor(`__show.app.ride.race.state === 'go'`, 30000);
await key('W', 6000);
await shot('03-racing', 0);
await key('ESC');
await shot('04-pause', 700);
await key('ESC'); // resume
await shot('05-resumed', 500);
await forceFinish();
await key('W', 1500);
await shot('06-finish', 300);
await page.waitFor(`__show.app.frontend.screen === 'results'`, 10000);
await shot('07-results', 1200);
await key('ENTER'); // focus 1 = Continue
await page.waitFor(`!__show.app.ride?.active && __show.app.frontend.screen === 'main'`, 60000);
await shot('08-back-in-menu', 2500);

// Time Attack: alone, no weapons; out through the pause menu
await key('ENTER');
await page.sleep(900);
await key('RIGHT');
await key('RIGHT');
await page.sleep(400);
await key('ENTER');
await page.waitFor(`__show.app.ride?.race && document.getElementById('loader').classList.contains('is-hidden')`, 120000);
await page.waitFor(`__show.app.ride.race.state === 'go'`, 30000);
await key('W', 4000);
await shot('09-time-attack', 0);
await key('ESC');
await page.sleep(500);
await key('DOWN');
await key('DOWN');
await key('DOWN');
await shot('10-pause-quit-focus', 300);
await key('ENTER');
await page.waitFor(`!__show.app.ride?.active && __show.app.frontend.screen === 'main'`, 60000);
await shot('11-menu-after-quit', 2500);
console.log('records:', await page.ev(`JSON.stringify(Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('record')).map((k) => [k, localStorage.getItem(k)])))`));
console.log('logs:', JSON.stringify(page.logs.slice(-15)));
page.close();
