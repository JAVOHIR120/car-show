// Smoke test of the packaged game: it must open on the intro, skip to the title and main menu,
// start a race and play its sound, with no errors in the console.
//   "desktop/release/win-unpacked/Car Show.exe" --remote-debugging-port=9335
//   node tools/test/exe-smoke.mjs 9335 <outDir>
import { mkdirSync } from 'node:fs';
import { connect } from './cdp.mjs';

const [port, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port));
const key = (code, k, vk, holdMs) => page.key(code, k, vk, holdMs);
const ENTER = ['Enter', 'Enter', 13];
const where = () => page.ev(`[...document.querySelectorAll('.fe-screen')].filter((s) => !s.hidden).map((s) => s.dataset.screen || s.id).join(',')`);

await page.waitFor(`document.readyState === 'complete'`, 60000);
console.log('url', await page.ev('location.href'));
await page.sleep(2500);
await page.shot(`${outDir}/01-intro.png`);
await key('Space', ' ', 32);
await page.sleep(1500);
await page.shot(`${outDir}/02-title.png`);
console.log('after skip:', await where());
await key(...ENTER);
await page.sleep(900);
console.log('after enter:', await where());
await page.shot(`${outDir}/03-main.png`);
await key(...ENTER); // race
await page.sleep(700);
await key(...ENTER); // events
await page.sleep(900);
await key(...ENTER); // the first event
await page.waitFor(`document.getElementById('loader')?.classList.contains('is-hidden')`, 120000);
await page.sleep(6000);
await key('KeyW', 'w', 87, 4000);
await page.shot(`${outDir}/04-race.png`);
console.log('errors:', JSON.stringify(page.logs.filter((l) => /^(error|exception)/.test(l)).slice(-10)));
console.log('last logs:', JSON.stringify(page.logs.slice(-6)));
page.close();
