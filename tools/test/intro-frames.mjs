// Stills of the intro at chosen moments, drawn from its pure pose(t): the styleframes.
//   node tools/test/intro-frames.mjs <port> <outDir> t1 t2 …
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const [port, outDir, ...times] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port));
await page.waitFor(`!!(window.__show?.app?.car && window.__show.app.stage.env && !window.__show.app.busy)`);
await page.sleep(2500);
console.log(
  'setup',
  await page.ev(`(async () => {
    document.getElementById('ui').style.visibility = 'hidden';
    const { Intro } = await import('/src/scene/intro.js');
    const app = __show.app;
    app.stage.renderer.setAnimationLoop(null);
    window.__intro = new Intro(app.stage);
    __intro.begin();
    return JSON.stringify({ car: app.config.id, size: app.car.size.toArray().map((v) => +v.toFixed(2)), fit: +app.stage.rig.fitRadius.toFixed(2) });
  })()`),
);
for (const t of times.map(Number)) {
  const info = await page.ev(`(() => {
    const app = __show.app; const car = app.car;
    // the lamps as the engine would have them by then (they come on when it catches, ~0.8 s after the starter)
    car.setLights(${t} >= 3.1);
    for (let k = 0; k < 30; k++) car.update(0.05, { wheelOmega: 0, rollTorque: 0, accel: 0 }, true);
    __intro.pose(${t});
    app.stage.renderNow();
    const p = app.stage.camera.position;
    return JSON.stringify({ cam: [p.x, p.y, p.z].map((v) => +v.toFixed(2)) });
  })()`);
  await page.sleep(250);
  const file = join(outDir, `intro-t${String(t).replace('.', '_')}.png`);
  await page.shot(file);
  console.log(t, info, file);
}
console.log('logs:', JSON.stringify(page.logs.slice(-8)));
page.close();
