// Surfaces of the city, drawn on canvases at load: no image files to fetch. Each texture is one
// repeating tile; the size it covers in metres is given where the geometry lays it out.
import { CanvasTexture, SRGBColorSpace, NoColorSpace, RepeatWrapping } from 'three';

let _seed = 20261128;
const rand = () => (_seed = (_seed * 16807) % 2147483647) / 2147483647;
const pick = (list) => list[Math.floor(rand() * list.length)];

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function texture(c, { srgb = true, anisotropy = 8 } = {}) {
  const t = new CanvasTexture(c);
  t.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}

/** Grain: many small dots. Drawn wrapped, so the tile repeats without a seam. */
function grain(ctx, w, h, count, colors, size = [1, 2.2], alpha = [0.04, 0.14]) {
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const s = size[0] + rand() * (size[1] - size[0]);
    ctx.globalAlpha = alpha[0] + rand() * (alpha[1] - alpha[0]);
    ctx.fillStyle = pick(colors);
    for (const ox of [0, -w, w]) for (const oy of [0, -h, h]) ctx.fillRect(x + ox, y + oy, s, s);
  }
  ctx.globalAlpha = 1;
}

/** Large soft patches, wrapped. */
function blotches(ctx, w, h, count, colors, radius = [30, 90], alpha = 0.08) {
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const r = radius[0] + rand() * (radius[1] - radius[0]);
    const col = pick(colors);
    for (const ox of [0, -w, w]) {
      for (const oy of [0, -h, h]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
        g.addColorStop(0, col);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = alpha;
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
      }
    }
  }
  ctx.globalAlpha = 1;
}

/** Pointed (four-centred) arch as a closed path: feet at x0/x1 on yBase, springing at ySpring. */
function archPath(ctx, x0, x1, yBase, ySpring, yApex) {
  const xm = (x0 + x1) / 2;
  const half = (x1 - x0) / 2;
  const rise = ySpring - yApex;
  ctx.beginPath();
  ctx.moveTo(x0, yBase);
  ctx.lineTo(x0, ySpring);
  ctx.bezierCurveTo(x0, ySpring - rise * 0.58, xm - half * 0.42, yApex + rise * 0.16, xm, yApex);
  ctx.bezierCurveTo(xm + half * 0.42, yApex + rise * 0.16, x1, ySpring - rise * 0.58, x1, ySpring);
  ctx.lineTo(x1, yBase);
  ctx.closePath();
}

function star8(ctx, cx, cy, r, fill, stroke) {
  ctx.beginPath();
  for (let k = 0; k < 16; k++) {
    const a = (k * Math.PI) / 8;
    const rr = k % 2 === 0 ? r : r * 0.62;
    ctx[k ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

const TAN = ['#c8a678', '#bf9a6c', '#d1b185', '#c2a073', '#b89263'];
const COBALT = '#1d4f9a';
const TURQUOISE = '#19a3b4';
const OCHRE = '#d9a441';
const WHITE = '#efe9da';

function bricks(ctx, w, h, rows, perRow, colors = TAN, mortar = '#a58c69') {
  ctx.fillStyle = mortar;
  ctx.fillRect(0, 0, w, h);
  const bh = h / rows;
  const bw = w / perRow;
  for (let r = 0; r < rows; r++) {
    const shift = r % 2 ? bw / 2 : 0;
    for (let b = -1; b < perRow + 1; b++) {
      ctx.fillStyle = pick(colors);
      ctx.fillRect(b * bw + shift + 1, r * bh + 1, bw - 2, bh - 2);
    }
  }
}

/**
 * @param {number} anisotropy
 * @param {CanvasImageSource|null} plaster a photograph of plaster, the ground of every facade
 * @param {number} size the facade sheets, pixels across (four bays)
 * @param {CanvasImageSource|null} brick a photograph of brick, for the brick-faced sheets
 * @param {CanvasImageSource|null} brickNormal the brick's normal map
 * @param {CanvasImageSource|null} plasterNormal the plaster's normal map
 */
export function makeTextures(anisotropy = 8, plaster = null, size = 1024, brick = null, brickNormal = null, plasterNormal = null) {
  _seed = 20261128;
  const opt = { anisotropy };
  const T = {};

  // --- ordinary buildings: a sheet of four bays by four storeys ---------------------------------
  // The bottom row is the ground floor (a plinth, a door in one bay); the three rows above it
  // are upper storeys, no two windows quite alike. A second picture marks the glass (green:
  // roughness, blue: metalness), so the windows mirror the sky instead of being painted dark.
  const facade = (kind, brickImg = null) => {
    const house = kind === 'house';
    const c = size / 4; // one bay by one storey, in pixels
    const k = c / 256; // the drawing below is laid out for a bay of 256 pixels
    const [cv, x] = canvas(size, size);
    const [rc, rx] = canvas(size, size);
    // relief: the brick's or the plaster's own normal map under the wall, flat under the features
    const [nc, nx] = canvas(size, size);
    nx.fillStyle = 'rgb(128,128,255)';
    nx.fillRect(0, 0, size, size);
    x.fillStyle = house ? '#eeeae2' : '#e9e5dd';
    x.fillRect(0, 0, size, size);
    if (brickImg) {
      // fired yellow brick, laid true to scale (a tile of the photograph is 2 m across), as
      // Samarkand builds its houses and many of its blocks of flats
      const bw = (2 / (house ? 3.6 : 3.3)) * c;
      const bh = (2 / 3.1) * c;
      for (let yy = 0; yy < size; yy += bh) for (let xx = 0; xx < size; xx += bw) x.drawImage(brickImg, xx, yy, bw + 0.5, bh + 0.5);
      if (brickNormal) for (let yy = 0; yy < size; yy += bh) for (let xx = 0; xx < size; xx += bw) nx.drawImage(brickNormal, xx, yy, bw + 0.5, bh + 0.5);
    } else if (plaster) {
      // a photograph of real plaster, lifted towards white so each building can take its own colour
      x.drawImage(plaster, 0, 0, size, size);
      x.fillStyle = 'rgba(255,255,255,0.64)';
      x.fillRect(0, 0, size, size);
      if (plasterNormal) for (let yy = 0; yy < size; yy += c * 2) for (let xx = 0; xx < size; xx += c * 2) nx.drawImage(plasterNormal, xx, yy, c * 2 + 0.5, c * 2 + 0.5);
    }
    blotches(x, size, size, brickImg ? 14 : 30, ['#d8d2c6', '#f7f4ee'], [30 * k, 110 * k], 0.16);
    grain(x, size, size, Math.round(6400 * k * k * 4), ['#cfc8ba', '#ffffff', '#bdb5a6'], [1, 2], [0.04, 0.14]);
    rx.fillStyle = 'rgb(0,236,0)';
    rx.fillRect(0, 0, size, size);
    // paint a rectangle given in bay pixels; `mark` is its roughness and metalness, when it has its own
    let ox = 0;
    let oy = 0;
    const paint = (px, py, pw, ph, colour, mark) => {
      if (colour) {
        x.fillStyle = colour;
        x.fillRect(ox + px * k, oy + py * k, pw * k, ph * k);
      }
      if (mark) {
        rx.fillStyle = mark;
        rx.fillRect(ox + px * k, oy + py * k, pw * k, ph * k);
      }
    };
    const fade = (px, py, pw, ph, from, to) => {
      const g = x.createLinearGradient(0, oy + py * k, 0, oy + (py + ph) * k);
      g.addColorStop(0, from);
      g.addColorStop(1, to);
      paint(px, py, pw, ph, g);
    };
    const GLASS = 'rgb(0,22,232)';
    const PAINTED = 'rgb(0,150,0)';
    const pane = (px, py, pw, ph) => {
      fade(px, py, pw, ph, '#6c7f8e', '#8497a4');
      paint(px, py, pw, ph, null, GLASS);
    };

    const windowAt = (tall) => {
      const [wx, wy, ww, wh] = house ? [86, 64, 84, 112] : [50, 58, 156, tall ? 148 : 120];
      const frame = house ? pick(['#e9eef0', '#e9eef0', '#7fa3c4', '#6b4f3a', '#dfe6e9']) : pick(['#f1efe9', '#f1efe9', '#e4e2dc', '#8a6f55']);
      paint(wx - 6, wy - 6, ww + 12, wh + 12, 'rgba(52,46,38,0.34)'); // the reveal
      paint(wx - 3, wy - 3, ww + 6, wh + 6, frame, PAINTED);
      pane(wx, wy, ww, wh);
      // what stands behind the glass
      const v = rand();
      if (v < 0.3) {
        const left = rand() < 0.5 ? 0 : 0.45;
        paint(wx + ww * left, wy, ww * 0.55, wh, 'rgba(236,232,222,0.78)', 'rgb(0,60,110)'); // a net curtain
      } else if (v < 0.42) {
        paint(wx, wy, ww, wh, pick(['rgba(214,198,170,0.85)', 'rgba(190,150,140,0.8)', 'rgba(230,226,214,0.85)']), 'rgb(0,70,90)'); // drawn curtains
      } else if (v < 0.5) {
        paint(wx + ww * 0.52, wy + wh * 0.32, ww * 0.48, wh * 0.68, '#1d2227', 'rgb(0,200,0)'); // a casement stands open
      }
      fade(wx, wy, ww, wh * 0.16, 'rgba(20,24,28,0.5)', 'rgba(20,24,28,0)'); // the lintel's shadow
      for (const b of house ? [0.5] : [0.34, 0.67]) paint(wx + ww * b - 2, wy, 4, wh, frame, PAINTED);
      paint(wx, wy + wh * (house ? 0.34 : 0.3) - 2, ww, 4, frame, PAINTED);
      if (!tall) {
        paint(wx - 8, wy + wh + 3, ww + 16, 3, 'rgba(255,255,255,0.5)'); // sill
        paint(wx - 8, wy + wh + 6, ww + 16, 5, 'rgba(40,36,30,0.42)');
        for (let i = 0; i < 3; i++) fade(wx + rand() * ww, wy + wh + 11, 3 + rand() * 6, 30 + rand() * 40, 'rgba(90,80,66,0.16)', 'rgba(90,80,66,0)');
      }
      if (!house && !tall && rand() < 0.3) {
        // an air conditioner under the window
        paint(wx + ww - 44, wy + wh + 14, 46, 30, 'rgba(40,36,30,0.3)');
        paint(wx + ww - 46, wy + wh + 12, 46, 30, '#e6e7e4', 'rgb(0,120,0)');
        paint(wx + ww - 41, wy + wh + 17, 22, 20, '#b9bcba');
      }
    };
    const balcony = () => {
      windowAt(true);
      const col = pick(['#cfd3d6', '#b9c6cf', '#d6cdb8', '#a9b7a0', '#c9b9a6']);
      if (rand() < 0.45) {
        // glazed in, as most of them are
        paint(22, 60, 212, 94, '#e9ebe8', PAINTED);
        for (let i = 0; i < 4; i++) pane(26 + i * 52, 64, 48, 86);
        fade(26, 64, 204, 14, 'rgba(20,24,28,0.45)', 'rgba(20,24,28,0)');
      }
      paint(20, 152, 216, 62, col, 'rgb(0,170,0)'); // the parapet
      for (let i = 0; i < 9; i++) paint(20 + i * 24, 152, 2, 62, 'rgba(0,0,0,0.14)');
      paint(18, 148, 220, 5, '#f2f2ee', PAINTED); // rail
      paint(16, 214, 224, 7, '#bdbab2'); // slab
      fade(16, 221, 224, 22, 'rgba(30,28,24,0.42)', 'rgba(30,28,24,0)');
    };
    const doorAt = () => {
      const dw = house ? 76 : 124;
      const dh = house ? 180 : 190;
      const dx = (256 - dw) / 2;
      const dy = 256 - dh - 7;
      const leaf = house ? pick(['#3f6fa3', '#6a4a33', '#2f7d86', '#7d2f2a', '#d9d4c8', '#3f6fa3']) : pick(['#5b6168', '#6e4b36', '#4a5560']);
      paint(dx - 8, dy - 8, dw + 16, dh + 8, 'rgba(52,46,38,0.36)');
      paint(dx - 4, dy - 4, dw + 8, dh + 4, house ? '#e9e4d8' : '#d9d6cf', PAINTED);
      paint(dx, dy, dw, dh, leaf, 'rgb(0,128,0)');
      const leaves = house ? 1 : 2;
      for (let i = 0; i < leaves; i++) {
        const lx = dx + (dw / leaves) * i;
        const lw = dw / leaves;
        paint(lx + lw * 0.14, dy + dh * 0.56, lw * 0.72, dh * 0.34, 'rgba(0,0,0,0.16)');
        if (house) paint(lx + lw * 0.14, dy + dh * 0.1, lw * 0.72, dh * 0.36, 'rgba(0,0,0,0.16)');
        else pane(lx + lw * 0.16, dy + dh * 0.1, lw * 0.68, dh * 0.36);
        paint(lx + lw - 2, dy, 2, dh, 'rgba(0,0,0,0.3)');
      }
      paint(dx + dw * (house ? 0.84 : 0.47), dy + dh * 0.52, 5, 12, '#cfc7b0', 'rgb(0,60,200)'); // handle
      fade(dx, dy, dw, 22, 'rgba(20,20,20,0.5)', 'rgba(20,20,20,0)');
      if (!house) {
        paint(dx - 26, dy - 22, dw + 52, 10, '#c9c6be'); // canopy
        fade(dx - 26, dy - 12, dw + 52, 26, 'rgba(30,28,24,0.45)', 'rgba(30,28,24,0)');
      }
      paint(dx - 12, 249, dw + 24, 7, '#b5b1a8'); // step
    };

    for (let row = 0; row < 4; row++) {
      const door = Math.floor(rand() * 4);
      const loggia = row > 0 && !house ? Math.floor(rand() * 4) : -1;
      for (let bay = 0; bay < 4; bay++) {
        ox = bay * c;
        oy = (3 - row) * c; // row 0 is the bottom of the picture
        if (!house) {
          // panel joints
          paint(0, 0, 256, 3, 'rgba(70,66,60,0.4)');
          paint(0, 0, 3, 256, 'rgba(70,66,60,0.4)');
          paint(3, 3, 253, 2, 'rgba(255,255,255,0.28)');
        }
        if (row === 0) paint(0, house ? 222 : 216, 256, house ? 34 : 40, house ? 'rgba(96,88,76,0.5)' : 'rgba(84,80,74,0.55)'); // plinth
        if (row === 0 && bay === door) doorAt();
        else if (bay === loggia) balcony();
        else windowAt(false);
      }
    }
    // the features (windows, doors, frames, balconies) are marked in the roughness picture: flat there
    const marks = rx.getImageData(0, 0, size, size).data;
    const relief = nx.getImageData(0, 0, size, size);
    for (let i = 0; i < marks.length; i += 4) {
      if (marks[i + 1] !== 236) {
        relief.data[i] = 128;
        relief.data[i + 1] = 128;
        relief.data[i + 2] = 255;
      }
    }
    nx.putImageData(relief, 0, 0);
    // weathering: rain-washed streaks down the wall and grime along its foot
    for (let i = 0; i < 26; i++) {
      const sx = rand() * size;
      const g = x.createLinearGradient(0, rand() * size * 0.6, 0, size);
      g.addColorStop(0, 'rgba(70,62,52,0)');
      g.addColorStop(0.5, 'rgba(70,62,52,0.07)');
      g.addColorStop(1, 'rgba(70,62,52,0)');
      x.fillStyle = g;
      x.fillRect(sx, 0, 4 + rand() * 18, size);
    }
    return { map: texture(cv, opt), rough: texture(rc, { srgb: false, anisotropy }), normal: texture(nc, { srgb: false, anisotropy }) };
  };
  T.house = facade('house');
  T.block = facade('block');
  if (brick) {
    T.houseBrick = facade('house', brick);
    T.blockBrick = facade('block', brick);
  }

  // --- plaster for the courtyard walls: the photograph, lifted to take each yard's colour,
  // with the dust that rain splashes up along the foot (3 m per tile, the foot at the bottom)
  {
    const [cv, x] = canvas(512, 512);
    x.fillStyle = '#ece8df';
    x.fillRect(0, 0, 512, 512);
    if (plaster) {
      x.drawImage(plaster, 0, 0, 512, 512);
      x.fillStyle = 'rgba(255,255,255,0.66)';
      x.fillRect(0, 0, 512, 512);
    }
    blotches(x, 512, 512, 14, ['#d2cabb', '#f6f3ec'], [40, 120], 0.16);
    grain(x, 512, 512, 5000, ['#cfc8ba', '#ffffff', '#b9b1a2'], [1, 2.2], [0.04, 0.16]);
    const g = x.createLinearGradient(0, 512, 0, 400);
    g.addColorStop(0, 'rgba(120,104,82,0.5)');
    g.addColorStop(1, 'rgba(120,104,82,0)');
    x.fillStyle = g;
    x.fillRect(0, 400, 512, 112);
    T.plaster = texture(cv, opt);
  }

  // --- Soviet neoclassical front (the main building of Samarkand State University), one bay of
  // 4.2 m by the whole 15 m height: a rusticated terracotta ground floor, a white band, two cream
  // storeys of tall windows between white pilasters, a white entablature. Read from a photograph.
  {
    const W = 256;
    const H = 1024;
    const [cv, x] = canvas(W, H);
    const [rc, rx] = canvas(W, H);
    const [nc, nx] = canvas(W, H);
    const py = (m) => H - (m / 15) * H; // metres up the wall to pixels down the picture
    const px = (m) => (m / 4.2) * W;
    const box = (m0, m1, y0, y1, colour, mark) => {
      x.fillStyle = colour;
      x.fillRect(px(m0), py(y1), px(m1) - px(m0), py(y0) - py(y1));
      if (mark) {
        rx.fillStyle = mark;
        rx.fillRect(px(m0), py(y1), px(m1) - px(m0), py(y0) - py(y1));
      }
    };
    rx.fillStyle = 'rgb(0,225,0)';
    rx.fillRect(0, 0, W, H);
    nx.fillStyle = 'rgb(128,128,255)';
    nx.fillRect(0, 0, W, H);
    if (plaster) {
      x.drawImage(plaster, 0, 0, W, H);
      x.globalAlpha = 0.82;
    }
    box(0, 4.2, 0, 4.6, '#d48c5c'); // ground floor
    box(0, 4.2, 0, 0.6, '#9c5a3c'); // plinth
    box(0, 4.2, 5.0, 13.4, '#ead39a'); // upper storeys
    box(0, 4.2, 4.6, 5.0, '#f1ede2'); // band
    box(0, 4.2, 13.4, 15, '#f2eee4'); // entablature
    x.globalAlpha = 1;
    grain(x, W, H, 2600, ['#c9b58a', '#fff8e6', '#b98a62'], [1, 2], [0.04, 0.12]);
    // rustication: grooves every half metre on the ground floor
    for (let m = 1.1; m < 4.5; m += 0.5) box(0, 4.2, m, m + 0.05, 'rgba(90,50,30,0.45)');
    box(0, 4.2, 13.95, 14.05, 'rgba(120,110,90,0.35)'); // a line in the entablature
    box(0, 4.2, 4.6, 4.66, 'rgba(90,80,60,0.4)');
    // white pilasters at the bay's edges (half of one each side)
    box(0, 0.24, 5.0, 13.4, '#f4f1e8');
    box(3.96, 4.2, 5.0, 13.4, '#f4f1e8');
    box(0.24, 0.3, 5.0, 13.4, 'rgba(80,70,50,0.25)');
    box(3.9, 3.96, 5.0, 13.4, 'rgba(80,70,50,0.18)');
    const GLASS = 'rgb(0,22,232)';
    const FRAME = 'rgb(0,150,0)';
    const window_ = (cx, w, y0, y1) => {
      box(cx - w / 2 - 0.16, cx + w / 2 + 0.16, y0 - 0.14, y1 + 0.18, '#f4f1e8', FRAME); // surround
      box(cx - w / 2, cx + w / 2, y0, y1, '#3c4a55', GLASS);
      const g = x.createLinearGradient(0, py(y1), 0, py(y0));
      g.addColorStop(0, 'rgba(160,185,205,0.55)');
      g.addColorStop(1, 'rgba(40,52,62,0.2)');
      x.fillStyle = g;
      x.fillRect(px(cx - w / 2), py(y1), px(w) , py(y0) - py(y1));
      box(cx - 0.03, cx + 0.03, y0, y1, '#eef0ee', FRAME); // mullion
      box(cx - w / 2, cx + w / 2, y1 - (y1 - y0) * 0.3, y1 - (y1 - y0) * 0.3 + 0.06, '#eef0ee', FRAME); // transom
      box(cx - w / 2 - 0.25, cx + w / 2 + 0.25, y0 - 0.22, y0 - 0.12, '#e9e4d6'); // sill
      box(cx - w / 2 - 0.25, cx + w / 2 + 0.25, y0 - 0.3, y0 - 0.22, 'rgba(60,50,40,0.35)');
    };
    window_(2.1, 1.5, 1.5, 3.7);
    window_(2.1, 1.6, 5.9, 8.8);
    window_(2.1, 1.6, 9.9, 12.6);
    // rain streaks
    for (let i = 0; i < 10; i++) {
      const g = x.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, 'rgba(90,80,60,0)');
      g.addColorStop(0.5, 'rgba(90,80,60,0.06)');
      g.addColorStop(1, 'rgba(90,80,60,0)');
      x.fillStyle = g;
      x.fillRect(rand() * W, 0, 3 + rand() * 8, H);
    }
    T.neo = { map: texture(cv, opt), rough: texture(rc, { srgb: false, anisotropy }), normal: texture(nc, { srgb: false, anisotropy }) };
  }

  // --- a fountain jet, as an alpha map (white on black): a slim column of water rising from a
  // ring of foam, opening into spray at the top that falls back round it. The full height of the
  // picture is the jet's height; it stands on three crossed planes.
  {
    const [cv, x] = canvas(128, 512);
    x.fillStyle = '#000';
    x.fillRect(0, 0, 128, 512);
    x.fillStyle = '#fff';
    const dot = (px, py, r, a) => {
      x.globalAlpha = a;
      x.beginPath();
      x.arc(px, py, r, 0, Math.PI * 2);
      x.fill();
    };
    // the column: dense near the axis, a little wider and looser going up
    // a solid white core, frayed at its edges
    for (let i = 0; i < 9000; i++) {
      const t = rand();
      const py = 504 - t * 470;
      const w = 2 + Math.pow(t, 1.5) * 10;
      const off = (rand() + rand() - 1) * w;
      dot(64 + off, py, 1.2 + rand() * 1.8, 0.3 + 0.35 * (1 - t * 0.5));
    }
    // droplets thrown off it all the way up, the higher the farther
    for (let i = 0; i < 5000; i++) {
      const t = rand();
      const py = 504 - t * 470;
      const w = 4 + t * 30;
      const off = (rand() - 0.5) * 2 * w;
      dot(64 + off, py, 0.7 + rand() * 1.3, 0.08 + 0.25 * rand());
    }
    // the crown: spray thrown out and falling back in arcs
    for (let i = 0; i < 3600; i++) {
      const side = rand() < 0.5 ? -1 : 1;
      const s = rand();
      const reach = 6 + rand() * 20;
      const px = 64 + side * (8 + reach * s);
      const py = 40 + s * s * (40 + reach * 9) + (rand() - 0.5) * 12;
      dot(px, py, 0.9 + rand() * 1.6, 0.05 + 0.12 * (1 - s));
    }
    // the foam where it falls on the water
    for (let i = 0; i < 1200; i++) {
      const px = 64 + (rand() + rand() - 1) * 20;
      const py = 509 - rand() * rand() * 22;
      dot(px, py, 1.2 + rand() * 2.4, 0.08 + 0.14 * rand());
    }
    x.globalAlpha = 1;
    T.jet = texture(cv, { srgb: false, anisotropy });
  }

  // --- a crescent bed of flowers, its rows running along it (v across the bed, 2 m a tile along):
  // yellow pansies at the edges, white, deep purple and red between, as the city plants them
  {
    const [cv, x] = canvas(256, 128);
    x.fillStyle = '#2c4420';
    x.fillRect(0, 0, 256, 128);
    grain(x, 256, 128, 1800, ['#3c6428', '#22361a', '#4a7430'], [2, 4], [0.4, 0.8]);
    const rows = [
      [0, 0.17, ['#f4d22a', '#f7de48', '#e9c21c']],
      [0.17, 0.33, ['#f4f1e8', '#e9e4d6', '#fbf8f0']],
      [0.33, 0.62, ['#4f2a86', '#6a3ea6', '#3e2370', '#7a4db8']],
      [0.62, 0.8, ['#b0203a', '#c8344a', '#8e1a30', '#f4f1e8']],
      [0.8, 1, ['#f4d22a', '#f7de48', '#e9c21c']],
    ];
    for (const [v0, v1, cols] of rows) {
      for (let i = 0; i < 900; i++) {
        const py = (v0 + rand() * (v1 - v0)) * 128;
        const px = rand() * 256;
        x.fillStyle = pick(cols);
        const r = 2.2 + rand() * 2.6;
        for (const ox of [0, -256, 256]) {
          x.beginPath();
          x.arc(px + ox, py, r, 0, Math.PI * 2);
          x.fill();
        }
      }
    }
    T.beds = texture(cv, opt);
  }

  // --- the institute's name in bronze letters over its portico, as the photograph shows it
  {
    const [cv, x] = canvas(2048, 128);
    x.clearRect(0, 0, 2048, 128);
    x.font = 'bold 92px Georgia, "Times New Roman", serif';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const text = 'SAMARQAND DAVLAT CHET TILLAR INSTITUTI';
    const w = x.measureText(text).width;
    x.save();
    x.translate(1024, 66);
    x.scale(Math.min(1, 1980 / w), 1);
    x.fillStyle = 'rgba(40,28,12,0.9)';
    x.fillText(text, 3, 4);
    x.fillStyle = '#c29a52';
    x.fillText(text, 0, 0);
    x.restore();
    const t = texture(cv, opt);
    t.wrapS = t.wrapT = 1001; // ClampToEdgeWrapping
    T.sign = t;
  }

  // --- a flowerbed seen from a few metres: dense small blooms over dark leaves (1.6 m a tile)
  {
    const [cv, x] = canvas(256, 256);
    x.fillStyle = '#2f4a22';
    x.fillRect(0, 0, 256, 256);
    grain(x, 256, 256, 2600, ['#3f6a2c', '#24391a', '#4d7a33'], [2, 4], [0.4, 0.8]);
    const blooms = ['#f2d22e', '#f5e04a', '#6a3fa0', '#8a55c4', '#f4f1ea', '#e8e3d6', '#d8352a', '#ef7b2a'];
    for (let i = 0; i < 1500; i++) {
      x.fillStyle = blooms[Math.floor(rand() * blooms.length)];
      const r = 2 + rand() * 3.5;
      const bx = rand() * 256;
      const by = rand() * 256;
      for (const [dx, dy] of [[0, 0], [256, 0], [0, 256], [256, 256], [-256, 0], [0, -256]]) {
        x.beginPath();
        x.arc(bx + dx, by + dy, r, 0, Math.PI * 2);
        x.fill();
      }
    }
    T.flowers = texture(cv, opt);
  }

  // --- the kerb's paint: a metre white, a metre black (u runs two metres a repeat)
  {
    const [cv, x] = canvas(64, 16);
    x.fillStyle = '#e9e7e0';
    x.fillRect(0, 0, 32, 16);
    x.fillStyle = '#2b2b2a';
    x.fillRect(32, 0, 32, 16);
    grain(x, 64, 16, 120, ['#9a978f', '#555451'], [1, 1.6], [0.08, 0.25]);
    T.kerbStripe = texture(cv, opt);
  }

  // --- a yard gate: two leaves of pressed steel, pale so each yard paints its own ----------------
  {
    const [cv, x] = canvas(256, 256);
    x.fillStyle = '#d6d6d2';
    x.fillRect(0, 0, 256, 256);
    grain(x, 256, 256, 900, ['#bdbdb8', '#ecece8'], [1, 2], [0.05, 0.16]);
    x.fillStyle = 'rgba(0,0,0,0.3)';
    x.fillRect(0, 0, 256, 8); // the frame
    x.fillRect(0, 0, 7, 256);
    x.fillRect(249, 0, 7, 256);
    x.fillRect(126, 8, 4, 248); // where the leaves meet
    for (const lx of [7, 130]) {
      // the open-work band on top
      x.fillStyle = 'rgba(0,0,0,0.42)';
      x.fillRect(lx + 6, 14, 107, 44);
      x.fillStyle = '#d9d9d5';
      for (let i = 0; i <= 8; i++) x.fillRect(lx + 6 + i * 13, 14, 3, 44);
      x.fillRect(lx + 6, 34, 107, 3);
      // two pressed panels with a lozenge, as the smiths of the mahalla make them
      for (const py of [68, 160]) {
        x.strokeStyle = 'rgba(0,0,0,0.34)';
        x.lineWidth = 2;
        x.strokeRect(lx + 8, py, 103, 82);
        x.strokeStyle = 'rgba(255,255,255,0.45)';
        x.strokeRect(lx + 10, py + 2, 103, 82);
        x.beginPath();
        x.moveTo(lx + 59, py + 10);
        x.lineTo(lx + 100, py + 41);
        x.lineTo(lx + 59, py + 72);
        x.lineTo(lx + 18, py + 41);
        x.closePath();
        x.strokeStyle = 'rgba(0,0,0,0.3)';
        x.stroke();
        x.fillStyle = 'rgba(255,255,255,0.14)';
        x.fill();
      }
    }
    const g = x.createLinearGradient(0, 200, 0, 256); // dust and rust along the foot
    g.addColorStop(0, 'rgba(96,72,48,0)');
    g.addColorStop(1, 'rgba(96,72,48,0.4)');
    x.fillStyle = g;
    x.fillRect(0, 200, 256, 56);
    T.gate = texture(cv, opt);
  }

  // --- historic fabric ----------------------------------------------------------------------
  {
    // fired brick, 2 m per tile
    const [c, x] = canvas(512, 512);
    bricks(x, 512, 512, 20, 8);
    grain(x, 512, 512, 5000, ['#8f7653', '#e2c99f'], [1, 2.2], [0.05, 0.22]);
    T.brick = texture(c, opt);
  }
  {
    // one bay of a madrasa wing: brick, a tiled frame, a pointed niche with a lattice door
    const [c, x] = canvas(512, 512);
    bricks(x, 512, 512, 40, 14);
    grain(x, 512, 512, 4000, ['#8f7653', '#e2c99f'], [1, 2], [0.05, 0.2]);
    // tile frame
    x.fillStyle = COBALT;
    x.fillRect(58, 44, 396, 430);
    for (let i = 0; i < 26; i++) {
      for (const [fx, fy] of [[64 + i * 15, 50], [64 + i * 15, 458], [64, 50 + i * 16.3], [440, 50 + i * 16.3]]) {
        x.fillStyle = i % 2 ? TURQUOISE : WHITE;
        x.fillRect(fx, fy, 8, 8);
      }
    }
    // spandrels
    x.fillStyle = '#c9a877';
    x.fillRect(82, 68, 348, 406);
    x.fillStyle = COBALT;
    x.fillRect(82, 68, 348, 190);
    for (let i = 0; i < 70; i++) star8(x, 90 + rand() * 332, 76 + rand() * 174, 5 + rand() * 5, pick([TURQUOISE, WHITE, OCHRE]));
    // niche
    archPath(x, 108, 404, 474, 250, 92);
    const g = x.createLinearGradient(0, 92, 0, 474);
    g.addColorStop(0, '#1c1a19');
    g.addColorStop(0.6, '#34302b');
    g.addColorStop(1, '#4a443c');
    x.fillStyle = g;
    x.fill();
    x.lineWidth = 7;
    x.strokeStyle = TURQUOISE;
    x.stroke();
    // lattice door at the back of the niche
    x.fillStyle = '#4b3523';
    x.fillRect(196, 300, 120, 174);
    x.strokeStyle = '#2a1c11';
    x.lineWidth = 3;
    for (let i = 0; i <= 6; i++) {
      x.beginPath();
      x.moveTo(196 + i * 20, 300);
      x.lineTo(196 + i * 20, 474);
      x.stroke();
    }
    for (let j = 0; j <= 8; j++) {
      x.beginPath();
      x.moveTo(196, 300 + j * 21.75);
      x.lineTo(316, 300 + j * 21.75);
      x.stroke();
    }
    T.arcade = texture(c, opt);
  }
  {
    // girih mosaic for the great portals, 4 m per tile
    const [c, x] = canvas(512, 512);
    x.fillStyle = '#c9a877';
    x.fillRect(0, 0, 512, 512);
    grain(x, 512, 512, 3000, ['#9a815c', '#e5cfa8'], [1, 2], [0.06, 0.2]);
    x.lineWidth = 3;
    const cell = 128;
    for (let i = -1; i <= 4; i++) {
      for (let j = -1; j <= 4; j++) {
        const cx = i * cell + cell / 2;
        const cy = j * cell + cell / 2;
        star8(x, cx, cy, 44, (i + j) % 2 ? COBALT : TURQUOISE, WHITE);
        star8(x, cx, cy, 18, OCHRE, WHITE);
        // the crosses between the stars
        x.fillStyle = (i + j) % 2 ? TURQUOISE : COBALT;
        x.save();
        x.translate(cx + cell / 2, cy + cell / 2);
        x.rotate(Math.PI / 4);
        x.fillRect(-17, -17, 34, 34);
        x.strokeStyle = WHITE;
        x.strokeRect(-17, -17, 34, 34);
        x.restore();
      }
    }
    T.mosaic = texture(c, opt);
  }
  {
    // band of stars for drums, 3 m by 1.5 m per tile
    const [c, x] = canvas(512, 256);
    x.fillStyle = COBALT;
    x.fillRect(0, 0, 512, 256);
    x.fillStyle = WHITE;
    x.fillRect(0, 0, 512, 12);
    x.fillRect(0, 244, 512, 12);
    x.fillStyle = TURQUOISE;
    x.fillRect(0, 12, 512, 10);
    x.fillRect(0, 234, 512, 10);
    x.lineWidth = 3;
    for (let i = 0; i < 4; i++) {
      star8(x, 64 + i * 128, 128, 52, TURQUOISE, WHITE);
      star8(x, 64 + i * 128, 128, 22, OCHRE, WHITE);
      star8(x, i * 128, 128, 20, WHITE);
    }
    T.band = texture(c, opt);
  }
  {
    // minaret shaft: glazed bricks laid in a diagonal lattice, 2 m per tile
    const [c, x] = canvas(256, 256);
    bricks(x, 256, 256, 16, 6);
    x.lineWidth = 9;
    x.strokeStyle = COBALT;
    for (let k = -4; k <= 8; k++) {
      x.beginPath();
      x.moveTo(k * 64, 0);
      x.lineTo(k * 64 + 256, 256);
      x.moveTo(k * 64, 0);
      x.lineTo(k * 64 - 256, 256);
      x.stroke();
    }
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) star8(x, i * 64 + (j % 2 ? 32 : 0), j * 32 * 2, 9, TURQUOISE, WHITE);
    T.minaret = texture(c, opt);
  }
  {
    // dome tiles: turquoise glaze, each tile a slightly different shade
    const [c, x] = canvas(256, 256);
    for (let j = 0; j < 16; j++) {
      for (let i = 0; i < 16; i++) {
        x.fillStyle = pick(['#18a2b3', '#1ca9ba', '#1599ab', '#22b0be', '#17a0b6', '#1a94aa']);
        x.fillRect(i * 16, j * 16, 16, 16);
      }
    }
    x.strokeStyle = 'rgba(8,60,72,0.55)';
    x.lineWidth = 1;
    for (let i = 0; i <= 16; i++) {
      x.beginPath();
      x.moveTo(i * 16 + 0.5, 0);
      x.lineTo(i * 16 + 0.5, 256);
      x.moveTo(0, i * 16 + 0.5);
      x.lineTo(256, i * 16 + 0.5);
      x.stroke();
    }
    T.dome = texture(c, opt);
  }
  return T;
}
