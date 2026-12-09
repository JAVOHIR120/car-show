// Record what the game really sends to the speakers (the last node of the engine's graph) while
// a scenario plays, with the master limiter's gain reduction sampled every frame.
//   node tools/test/audio-rec.mjs <port> <outDir> <garage|race|solo>
// Writes <outDir>/<scenario>.wav (48 kHz float stereo) and <scenario>.json (limiter trace, notes).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from './cdp.mjs';

const [port, outDir, scenario = 'garage'] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const page = await connect(Number(port));
const key = (code, k, vk, hold) => page.key(code, k, vk, hold);
const ENTER = ['Enter', 'Enter', 13];
const W = ['KeyW', 'w', 87];

// The recorder: an AudioWorklet that copies its input; tapped from the graph's last node.
const arm = `(async () => {
  const a = __show.app.audio, c = a.ctx;
  if (!window.__rec) {
    const code = "class R extends AudioWorkletProcessor{constructor(){super();this.on=false;this.port.onmessage=(e)=>{this.on=e.data};}process(i,o){const x=i[0];if(this.on&&x&&x.length){this.port.postMessage([x[0].slice(0),(x[1]||x[0]).slice(0)]);}return true;}}registerProcessor('rec',R);";
    await c.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
    const n = new AudioWorkletNode(c, 'rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
    const sink = c.createGain(); sink.gain.value = 0;
    n.connect(sink).connect(c.destination);
    a.out.connect(n);
    window.__rec = { n, L: [], R: [], red: [], on: false };
    n.port.onmessage = (e) => { if (window.__rec.on) { window.__rec.L.push(e.data[0]); window.__rec.R.push(e.data[1]); } };
    const tick = () => { if (window.__rec.on) window.__rec.red.push([+(c.currentTime.toFixed(3)), +a.limiter.reduction.toFixed(2)]); requestAnimationFrame(tick); };
    tick();
  }
  window.__rec.L = []; window.__rec.R = []; window.__rec.red = []; window.__rec.on = true; window.__rec.n.port.postMessage(true);
  return c.sampleRate;
})()`;
const stop = `(() => { window.__rec.on = false; window.__rec.n.port.postMessage(false); const n = window.__rec.L.reduce((s, b) => s + b.length, 0); return n; })()`;
// Pull the take out in pieces (interleaved 16-bit would lose the overs: keep float).
async function pull(name, sr) {
  const n = await page.ev(stop);
  const chunks = [];
  const step = 48000; // samples per piece
  for (let at = 0; at < n; at += step) {
    const b64 = await page.ev(`(() => {
      const r = window.__rec, at = ${at}, len = Math.min(${step}, ${n} - at);
      if (!r.flatL) { const f = (list) => { const o = new Float32Array(${n}); let k = 0; for (const b of list) { o.set(b, k); k += b.length; } return o; }; r.flatL = f(r.L); r.flatR = f(r.R); }
      const out = new Float32Array(len * 2);
      for (let i = 0; i < len; i++) { out[2 * i] = r.flatL[at + i]; out[2 * i + 1] = r.flatR[at + i]; }
      const u8 = new Uint8Array(out.buffer); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
      return btoa(s);
    })()`);
    chunks.push(Buffer.from(b64, 'base64'));
  }
  await page.ev(`(() => { delete window.__rec.flatL; delete window.__rec.flatR; })()`);
  const data = Buffer.concat(chunks);
  const hdr = Buffer.alloc(44);
  hdr.write('RIFF', 0);
  hdr.writeUInt32LE(36 + data.length, 4);
  hdr.write('WAVEfmt ', 8);
  hdr.writeUInt32LE(16, 16);
  hdr.writeUInt16LE(3, 20); // IEEE float
  hdr.writeUInt16LE(2, 22);
  hdr.writeUInt32LE(sr, 24);
  hdr.writeUInt32LE(sr * 8, 28);
  hdr.writeUInt16LE(8, 32);
  hdr.writeUInt16LE(32, 34);
  hdr.write('data', 36);
  hdr.writeUInt32LE(data.length, 40);
  writeFileSync(join(outDir, `${name}.wav`), Buffer.concat([hdr, data]));
  const red = await page.ev(`JSON.stringify(window.__rec.red)`);
  writeFileSync(join(outDir, `${name}.json`), red);
  const r = JSON.parse(red).map((x) => x[1]);
  console.log(`${name}: ${(n / sr).toFixed(1)} s, limiter reduction max ${Math.min(...r).toFixed(1)} dB, mean ${(r.reduce((s, v) => s + v, 0) / r.length).toFixed(2)} dB, frames under -1 dB ${((100 * r.filter((v) => v < -1).length) / r.length).toFixed(0)}%`);
}

await page.waitFor(`window.__show?.app?.frontend?.intro?.done || window.__show?.app?.frontend?.intro?.t > 0.5`, 60000);
await key('Space', ' ', 32); // skip the intro
await page.sleep(800);

if (scenario === 'garage') {
  await key(...ENTER); // title -> main
  await page.sleep(400);
  await key('ArrowDown', 'ArrowDown', 40);
  await key(...ENTER); // garage
  await page.sleep(1500);
  if ((await page.ev(`__show.app.sim?.state`)) !== 'off') { await key('KeyE', 'e', 69); await page.sleep(2500); }
  const sr = await page.ev(arm);
  await key('KeyE', 'e', 69); // start
  await page.sleep(3500);
  for (const hold of [600, 1500, 2600]) {
    await key(...W, hold); // rev and let go: the fall and the pops
    await page.sleep(2200);
  }
  await pull('garage', sr);
} else {
  await key(...ENTER);
  await page.sleep(400);
  await key(...ENTER); // events
  await page.sleep(900);
  if (scenario === 'solo') {
    await key('ArrowRight', 'ArrowRight', 39);
    await key('ArrowRight', 'ArrowRight', 39);
  }
  await key(...ENTER);
  await page.waitFor(`__show.app.ride?.race && document.getElementById('loader').classList.contains('is-hidden')`, 120000);
  await page.waitFor(`__show.app.ride.race.state === 'lights' || __show.app.ride.race.state === 'go'`, 30000);
  const sr = await page.ev(arm);
  await page.waitFor(`__show.app.ride.race.state === 'go'`, 30000);
  await key(...W, 9000);
  await page.sleep(2500); // the lift: pops
  await key(...W, 4000);
  await page.sleep(1500);
  await pull(scenario, sr);
}
console.log('logs:', JSON.stringify(page.logs.slice(-10)));
page.close();
