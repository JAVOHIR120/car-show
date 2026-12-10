// Smoke test of the packaged game: it must open on the intro, skip to the title and main menu,
// start a race, start the engine, drive, make a handbrake turn and change the camera, with no
// errors in the console.
//   "desktop/release/win-unpacked/Car Show.exe" --remote-debugging-port=9335
//   node tools/test/exe-smoke.mjs 9335 <outDir>
import { mkdirSync } from 'node:fs';
import { connect } from './cdp.mjs';

const [port, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port));
const key = (code, k, vk, holdMs) => page.key(code, k, vk, holdMs);
const ENTER = ['Enter', 'Enter', 13];
const W = ['KeyW', 'w', 87];
const where = () => page.ev(`[...document.querySelectorAll('.fe-screen')].filter((s) => !s.hidden).map((s) => s.dataset.screen || s.id).join(',')`);

await page.waitFor(`document.readyState === 'complete'`, 60000);
console.log('url', await page.ev('location.href'));
await page.sleep(2500);
await page.shot(`${outDir}/01-intro.png`);
await key('Space', ' ', 32);
await page.sleep(1500);
await page.shot(`${outDir}/02-title.png`);
console.log('after skip:', await where());
// title → main → events, from whichever screen the skip landed on
for (let i = 0; i < 6 && !(await where()).includes('events'); i++) {
  await key(...ENTER);
  await page.sleep(900);
  if (i === 0) await page.shot(`${outDir}/03-main.png`);
}
console.log('menu:', await where());
await key(...ENTER); // the first event
await page.waitFor(`document.getElementById('loader')?.classList.contains('is-hidden')`, 120000);
await page.sleep(2000);
await key(...ENTER); // start the engine: the lights begin once it runs
await page.sleep(8500); // five lights, then out
await key(...W, 4000);
await page.shot(`${outDir}/04-race.png`);
// the car must be moving with its engine on (an Enter on the grid once switched it off)
const speedo = () => page.ev(`({ kmh: +document.getElementById('fh-speed')?.textContent, off: document.getElementById('fh-speedo')?.classList.contains('is-off') })`);
console.log('after 4 s of throttle:', JSON.stringify(await speedo()));
// a handbrake turn: throttle held, full left and Space for half a second
await page.keyDown(...W);
await page.keyDown('KeyA', 'a', 65);
await page.sleep(150);
await page.keyDown('Space', ' ', 32);
await page.sleep(450);
await page.shot(`${outDir}/05-handbrake.png`);
console.log('in the handbrake turn:', JSON.stringify(await speedo()));
await page.keyUp('Space', ' ', 32);
await page.keyUp('KeyA', 'a', 65);
await page.sleep(800);
await page.keyUp(...W);
await key('Tab', 'Tab', 9);
await page.sleep(300);
await page.shot(`${outDir}/06-camera.png`);
console.log('toast:', await page.ev(`[...document.querySelectorAll('[class*="toast"]')].map((t) => t.textContent).join(' | ')`));
console.log('errors:', JSON.stringify(page.logs.filter((l) => /^(error|exception)/.test(l)).slice(-10)));
console.log('last logs:', JSON.stringify(page.logs.slice(-6)));
page.close();
