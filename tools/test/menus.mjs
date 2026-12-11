// Walk the game's menus with the keyboard and capture each screen.
//   node tools/test/menus.mjs <port> <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const [port, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port));
const shot = async (name, wait = 700) => {
  await page.sleep(wait);
  await page.shot(join(outDir, `${name}.png`));
  console.log('shot', name, await page.ev(`JSON.stringify({ screen: __show.app.frontend?.screen, focus: document.querySelector('.fe .is-focus')?.textContent?.replace(/\\s+/g, ' ').trim().slice(0, 40) ?? null })`));
};
const key = (code, k, vk) => page.key(code, k, vk);
const ENTER = ['Enter', 'Enter', 13];
const ESC = ['Escape', 'Escape', 27];
const DOWN = ['ArrowDown', 'ArrowDown', 40];
const UP = ['ArrowUp', 'ArrowUp', 38];
const RIGHT = ['ArrowRight', 'ArrowRight', 39];
const TAB = ['Tab', 'Tab', 9];
// a main-menu item by what it does (the list grows; the counts of arrow presses would not keep up)
const pick = async (act) => {
  await page.ev(`(() => { const fe = __show.app.frontend; fe._focus(fe._items().findIndex((b) => b.dataset.act === '${act}'), false); return 1; })()`);
  await key(...ENTER);
};

await page.waitFor(`!!window.__show?.app?.frontend?.intro`);
console.log('intro running');
await page.waitFor(`window.__show.app.frontend.intro.done`, 30000);
await shot('01-title', 1800);
await key(...ENTER);
await shot('02-main');
await key(...DOWN);
await shot('03-main-multiplayer-focus', 400);
await key(...UP);
await key(...ENTER);
await shot('04-events', 1900);
await key(...RIGHT);
await shot('05-events-pure', 500);
await key(...ESC);
await pick('garage');
await shot('06-garage', 1500);
await key(...RIGHT);
await shot('07-garage-paint', 900);
await key(...ESC);
await pick('options');
await shot('08-options-graphics');
await key(...TAB);
await shot('09-options-sound', 400);
await key(...TAB);
await shot('10-options-controls', 400);
await key(...ESC);
await pick('credits');
await shot('11-credits');
await key(...ESC);
await shot('12-main-again', 500);
console.log('logs:', JSON.stringify(page.logs.slice(-12)));
page.close();
