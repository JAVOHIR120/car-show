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

export function makeTextures(anisotropy = 8) {
  _seed = 20261128;
  const opt = { anisotropy };
  const T = {};

  // --- ground -------------------------------------------------------------------------------
  {
    // asphalt, 6 m per tile
    const [c, x] = canvas(512, 512);
    x.fillStyle = '#3b3c3f';
    x.fillRect(0, 0, 512, 512);
    blotches(x, 512, 512, 14, ['#2c2d30', '#48494c'], [40, 120], 0.16);
    grain(x, 512, 512, 9000, ['#5a5b5e', '#232426', '#6d6c68', '#2e2f31'], [1, 2.4], [0.1, 0.4]);
    T.asphalt = texture(c, opt);
  }
  {
    // bare ground between the houses, 12 m per tile
    const [c, x] = canvas(512, 512);
    x.fillStyle = '#8f8778';
    x.fillRect(0, 0, 512, 512);
    blotches(x, 512, 512, 22, ['#7c7466', '#a39a89', '#958a76'], [50, 150], 0.2);
    grain(x, 512, 512, 7000, ['#6f685c', '#b0a796', '#7f7869'], [1, 3], [0.08, 0.3]);
    T.ground = texture(c, opt);
  }
  {
    // pavement slabs, 2 m per tile (half-metre slabs)
    const [c, x] = canvas(256, 256);
    x.fillStyle = '#8f897c';
    x.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        x.fillStyle = pick(['#b8b1a2', '#b1aa9a', '#beb7a8', '#aaa393', '#b5ad9c']);
        x.fillRect(i * 64 + 1.5, j * 64 + 1.5, 61, 61);
      }
    }
    grain(x, 256, 256, 1800, ['#8c8576', '#d0c9ba'], [1, 2], [0.06, 0.22]);
    T.paving = texture(c, opt);
  }
  {
    // square stone: large warm slabs, 4 m per tile
    const [c, x] = canvas(256, 256);
    x.fillStyle = '#9c927f';
    x.fillRect(0, 0, 256, 256);
    for (let j = 0; j < 4; j++) {
      const shift = j % 2 ? 42 : 0;
      for (let i = -1; i < 4; i++) {
        x.fillStyle = pick(['#cdc2ad', '#c6baa4', '#d3c8b4', '#c0b49d']);
        x.fillRect(i * 85.33 + shift + 1.5, j * 64 + 1.5, 82.3, 61);
      }
    }
    grain(x, 256, 256, 1500, ['#a3987f', '#e0d6c3'], [1, 2], [0.06, 0.2]);
    T.plaza = texture(c, opt);
  }
  {
    // grass, 5 m per tile
    const [c, x] = canvas(256, 256);
    x.fillStyle = '#5b7a36';
    x.fillRect(0, 0, 256, 256);
    blotches(x, 256, 256, 16, ['#4a6a2a', '#6d8c3f', '#7d8f44'], [20, 70], 0.3);
    grain(x, 256, 256, 5000, ['#3f5c23', '#7fa04a', '#8c9a4c', '#4f7030'], [1, 2.4], [0.15, 0.5]);
    T.grass = texture(c, opt);
  }

  // --- ordinary buildings: one bay by one storey ---------------------------------------------
  const facade = (kind) => {
    const [c, x] = canvas(256, 256);
    const [rc, rx] = canvas(256, 256); // roughness (green channel)
    x.fillStyle = kind === 'house' ? '#eeeae2' : '#e9e5dd';
    x.fillRect(0, 0, 256, 256);
    blotches(x, 256, 256, 8, ['#d8d2c6', '#f7f4ee'], [30, 90], 0.25);
    grain(x, 256, 256, 2200, ['#cfc8ba', '#ffffff', '#bdb5a6'], [1, 2], [0.05, 0.2]);
    rx.fillStyle = 'rgb(236,236,236)';
    rx.fillRect(0, 0, 256, 256);
    if (kind === 'house') {
      // rain streaks under the eaves, a darker plinth
      for (let i = 0; i < 14; i++) {
        const sx = rand() * 256;
        const g = x.createLinearGradient(0, 0, 0, 90 + rand() * 80);
        g.addColorStop(0, 'rgba(90,80,66,0.16)');
        g.addColorStop(1, 'rgba(90,80,66,0)');
        x.fillStyle = g;
        x.fillRect(sx, 0, 3 + rand() * 7, 200);
      }
      x.fillStyle = 'rgba(96,88,76,0.5)';
      x.fillRect(0, 222, 256, 34);
    } else {
      // panel joints
      x.fillStyle = 'rgba(70,66,60,0.42)';
      x.fillRect(0, 0, 256, 3);
      x.fillRect(0, 0, 3, 256);
      x.fillStyle = 'rgba(255,255,255,0.3)';
      x.fillRect(0, 3, 256, 2);
    }
    // the window
    const [wx, wy, ww, wh] = kind === 'house' ? [88, 70, 80, 104] : [52, 62, 152, 116];
    x.fillStyle = 'rgba(60,54,46,0.3)'; // shadow of the reveal
    x.fillRect(wx - 5, wy - 4, ww + 10, wh + 10);
    x.fillStyle = kind === 'house' ? '#d9e3e6' : '#f1efe9'; // frame
    x.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
    const g = x.createLinearGradient(0, wy, 0, wy + wh);
    g.addColorStop(0, '#3b4a57');
    g.addColorStop(0.55, '#26313b');
    g.addColorStop(1, '#1b232b');
    x.fillStyle = g;
    x.fillRect(wx, wy, ww, wh);
    rx.fillStyle = 'rgb(28,28,28)';
    rx.fillRect(wx, wy, ww, wh);
    x.fillStyle = kind === 'house' ? '#d9e3e6' : '#f1efe9';
    const bars = kind === 'house' ? [0.5] : [0.34, 0.67];
    for (const b of bars) x.fillRect(wx + ww * b - 2, wy, 4, wh);
    x.fillRect(wx, wy + wh * (kind === 'house' ? 0.34 : 0.3) - 2, ww, 4);
    x.fillStyle = 'rgba(40,36,30,0.45)'; // sill
    x.fillRect(wx - 7, wy + wh + 3, ww + 14, 5);
    return { map: texture(c, opt), rough: texture(rc, { srgb: false, anisotropy }) };
  };
  T.house = facade('house');
  T.block = facade('block');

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
