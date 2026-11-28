// Where is the sun in an equirectangular Radiance .hdr? Prints its direction (three.js axes:
// +Y up, the picture's centre looks down -Z, as the engine maps an equirectangular backdrop)
// and the average colour of the horizon, for the fog.
// usage: node tools/city/hdr-sun.mjs <file.hdr>
import { readFileSync } from 'node:fs';

const buf = readFileSync(process.argv[2]);
let pos = 0;
const line = () => {
  let s = '';
  while (buf[pos] !== 0x0a) s += String.fromCharCode(buf[pos++]);
  pos++;
  return s;
};
let l = line();
if (!l.startsWith('#?')) throw new Error('not a Radiance file');
while ((l = line()) !== '') {
  /* header */
}
const size = line().match(/-Y (\d+) \+X (\d+)/);
if (!size) throw new Error('unsupported orientation');
const H = Number(size[1]);
const W = Number(size[2]);
const rgbe = new Uint8Array(W * H * 4);
for (let y = 0; y < H; y++) {
  if (buf[pos] !== 2 || buf[pos + 1] !== 2) throw new Error('only new-style RLE is supported');
  pos += 4;
  for (let c = 0; c < 4; c++) {
    let x = 0;
    while (x < W) {
      let n = buf[pos++];
      if (n > 128) {
        n -= 128;
        const v = buf[pos++];
        while (n--) rgbe[(y * W + x++) * 4 + c] = v;
      } else {
        while (n--) rgbe[(y * W + x++) * 4 + c] = buf[pos++];
      }
    }
  }
}
const lum = (i) => {
  const e = rgbe[i * 4 + 3];
  if (!e) return [0, 0, 0];
  const f = Math.pow(2, e - 136);
  return [rgbe[i * 4] * f, rgbe[i * 4 + 1] * f, rgbe[i * 4 + 2] * f];
};
// Centre of the brightest light: weighted by luminance above 60 % of the peak.
let peak = 0;
for (let i = 0; i < W * H; i++) {
  const [r, g, b] = lum(i);
  peak = Math.max(peak, 0.2126 * r + 0.7152 * g + 0.0722 * b);
}
let sx = 0;
let sy = 0;
let sw = 0;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const [r, g, b] = lum(y * W + x);
    const v = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (v > peak * 0.6) {
      sx += x * v;
      sy += y * v;
      sw += v;
    }
  }
}
const u = (sx / sw + 0.5) / W;
const v = (sy / sw + 0.5) / H;
// three.js equirect lookup: u = atan(dir.z, dir.x) / 2pi + 0.5, v = asin(dir.y) / pi + 0.5 (v up)
const phi = (u - 0.5) * 2 * Math.PI;
const theta = (0.5 - v) * Math.PI; // elevation
const dir = [Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)];
// Horizon band (2 degrees above the horizon), averaged all round.
const row = Math.round(H * (0.5 - 2 / 180));
let hr = 0;
let hg = 0;
let hb = 0;
for (let x = 0; x < W; x++) {
  const [r, g, b] = lum(row * W + x);
  hr += r;
  hg += g;
  hb += b;
}
// Upper sky for the ambient estimate.
const zr = Math.round(H * 0.12);
let zen = [0, 0, 0];
for (let x = 0; x < W; x++) {
  const c = lum(zr * W + x);
  zen = zen.map((s, k) => s + c[k] / W);
}
console.log(JSON.stringify({
  size: [W, H],
  peakLuminance: +peak.toFixed(1),
  sunUv: [+u.toFixed(4), +v.toFixed(4)],
  elevationDeg: +((theta * 180) / Math.PI).toFixed(1),
  azimuthDeg: +((phi * 180) / Math.PI).toFixed(1),
  sunDir: dir.map((d) => +d.toFixed(4)),
  horizonLinear: [hr / W, hg / W, hb / W].map((d) => +d.toFixed(3)),
  zenithLinear: zen.map((d) => +d.toFixed(3)),
}));
