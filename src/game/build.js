// The pools of light lamps throw on the ground: soft discs added onto the road and the yard, the way
// a lamp lights the ground at dusk, without a real light per lamp.
import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
} from 'three';

/** A soft round fall-off: bright in the middle, gone at the rim (the ground under a lamp). */
function poolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  // roughly 1 / (1 + (d/d0)^2), faded to zero at the edge
  for (let k = 0; k <= 16; k++) {
    const t = k / 16;
    const a = (1 / (1 + (t / 0.32) ** 2)) * (1 - t ** 3);
    r.addColorStop(t, `rgba(255,255,255,${a.toFixed(4)})`);
  }
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Pools of lamp light on the ground, collected and drawn as one instanced mesh. */
export class Pools {
  constructor() {
    this.list = [];
  }

  /** A pool of radius r (m) at (x, z), of a colour (hex) at a strength. */
  add(x, z, r, colour, strength = 1, y = 0.035) {
    this.list.push({ x, z, r, colour: new Color(colour).multiplyScalar(strength), y });
  }

  build(group, own) {
    if (!this.list.length) return null;
    const geo = own(new PlaneGeometry(2, 2));
    geo.rotateX(-Math.PI / 2);
    const tex = own(poolTexture());
    const mat = own(
      new MeshBasicMaterial({
        map: tex,
        blending: AdditiveBlending,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -6,
        polygonOffsetUnits: -12,
      }),
    );
    const im = new InstancedMesh(geo, mat, this.list.length);
    const m = new Matrix4();
    this.list.forEach((p, i) => {
      m.makeScale(p.r, 1, p.r).setPosition(p.x, p.y, p.z);
      im.setMatrixAt(i, m);
      im.setColorAt(i, p.colour);
    });
    im.renderOrder = 14;
    im.frustumCulled = false;
    im.name = 'light-pools';
    group.add(im);
    return im;
  }
}
