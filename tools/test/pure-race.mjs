// The intro skipped with a key, then a Pure Race (rivals, no weapons): no pods on the track, no
// weapon in anyone's hands, the place box on.
//   node tools/test/pure-race.mjs <port> <outDir>
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const [port, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port));
const key = (code, k, vk, hold) => page.key(code, k, vk, hold);

await page.waitFor(`!!window.__show?.app?.frontend?.intro && window.__show.app.frontend.intro.t > 1.2`, 60000);
await key('Space', ' ', 32);
await page.sleep(700);
console.log('after skip', await page.ev(`JSON.stringify({ done: __show.app.frontend.intro.done, screen: __show.app.frontend.screen, title: document.querySelector('[data-screen=title]').className, rig: __show.app.stage.rig.enabled })`));
await page.shot(join(outDir, '01-skipped.png'));
await key('Enter', 'Enter', 13);
await page.sleep(500);
await key('Enter', 'Enter', 13);
await page.sleep(900);
await key('ArrowRight', 'ArrowRight', 39);
await page.sleep(300);
await key('Enter', 'Enter', 13);
await page.waitFor(`__show.app.ride?.race?.state === 'go'`, 120000);
await key('KeyW', 'w', 87, 9000);
const report = await page.ev(`JSON.stringify((() => {
  const c = __show.app.ride.combat;
  return {
    rules: c.rules,
    pods: c.pods.length,
    podsShown: c.pods.filter((p) => p.mesh.visible || p.icon.visible || p.active).length,
    held: c.field.map((car) => (car.weapons ?? []).filter(Boolean).length),
    rivals: c.field.length,
    hud: document.querySelector('.cb').className,
  };
})())`);
console.log('pure race', report);
await page.shot(join(outDir, '02-pure-race.png'));
await key('Escape', 'Escape', 27);
await page.sleep(400);
for (let i = 0; i < 3; i++) await key('ArrowDown', 'ArrowDown', 40);
await key('Enter', 'Enter', 13);
await page.waitFor(`!__show.app.ride?.active && __show.app.frontend.screen === 'main'`, 60000);
console.log('back', await page.ev(`__show.app.frontend.screen`));
console.log('logs:', JSON.stringify(page.logs.slice(-15)));
page.close();
