import { Box3, BufferGeometry, Color, Group, MathUtils, MeshPhysicalMaterial, Quaternion, Sphere, Vector3 } from 'three';
import { collectPoints, fitWheel, partOnAxle, spokeCount } from './wheelAxis.js';
import { SPIN_BLUR_COPIES, spinBlurMaterial } from './spinBlur.js';

const TAU = Math.PI * 2;
// Below this turn per frame (radians) the wheel is drawn once: nothing can jump yet.
const BLUR_FROM = MathUtils.degToRad(0.2);
const X_AXIS = new Vector3(1, 0, 0);
const _box = new Box3();
const _v = new Vector3();
const BODY_PIVOT = new Vector3(0, 0.4, 0);
const _up = new Vector3(0, 1, 0);
const _steerQuat = new Quaternion();

const matches = (name, pattern) => (pattern ? pattern.test(name ?? '') : false);
const asList = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/**
 * Some models ship all four wheels as one mesh. Split such a mesh into the four corners of the
 * car (by the side each triangle lies on), so every wheel can turn on its own axle.
 * The pieces share the original vertex buffers; only the index differs.
 * @returns {{mesh: Mesh, box: Box3}[]} up to four pieces with their world-space bounds
 */
function splitByCorner(mesh, root) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const triangles = (index ? index.count : position.count) / 3;
  const at = (i) => (index ? index.getX(i) : i);

  // Vertex positions in the car's frame (root space), computed once.
  mesh.updateWorldMatrix(true, false);
  const toRoot = root.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const pts = new Float32Array(position.count * 3);
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(toRoot);
    pts[i * 3] = v.x;
    pts[i * 3 + 1] = v.y;
    pts[i * 3 + 2] = v.z;
  }

  const lists = [[], [], [], []];
  const boxes = [new Box3(), new Box3(), new Box3(), new Box3()];
  for (let t = 0; t < triangles; t++) {
    const a = at(t * 3);
    const b = at(t * 3 + 1);
    const c = at(t * 3 + 2);
    const cx = pts[a * 3] + pts[b * 3] + pts[c * 3];
    const cz = pts[a * 3 + 2] + pts[b * 3 + 2] + pts[c * 3 + 2];
    const corner = (cx > 0 ? 1 : 0) + (cz > 0 ? 2 : 0);
    lists[corner].push(a, b, c);
    for (const k of [a, b, c]) boxes[corner].expandByPoint(v.set(pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]));
  }

  const pieces = [];
  for (let corner = 0; corner < 4; corner++) {
    if (!lists[corner].length) continue;
    const g = new BufferGeometry();
    for (const name of Object.keys(geometry.attributes)) g.setAttribute(name, geometry.attributes[name]);
    g.setIndex(lists[corner]);
    // Bounds in the geometry's own space, so culling and shadows stay right for the piece.
    const local = new Box3();
    const p = new Vector3();
    for (const k of new Set(lists[corner])) local.expandByPoint(p.fromBufferAttribute(position, k));
    g.boundingBox = local;
    g.boundingSphere = local.getBoundingSphere(new Sphere());
    const piece = mesh.clone(false);
    piece.geometry = g;
    piece.name = `${mesh.name}:corner${corner}`;
    mesh.parent.add(piece);
    pieces.push({ mesh: piece, box: boxes[corner], corner });
  }
  mesh.removeFromParent(); // its vertex buffers live on in the pieces
  return pieces;
}

/**
 * One car on the turntable.
 *   root  : yaw only (the wheels live here, so they never tilt into the floor)
 *   body  : everything sprung; takes the small roll / pitch reactions
 *   wheels: spin pivots built from the bounding box of each wheel, so the model's own
 *           pivots do not matter
 *
 * Everything model specific comes from the car config (see src/cars.js):
 *   model   { url, yaw, scale, length }        orientation and real length in metres
 *   hide    [RegExp]                           duplicate / alternative parts to drop
 *   glass   [{ match, tint, opacity }]         materials replaced by thin tinted glass
 *   paint   { match, flake, options }          materials recoloured by the swatches
 *   lights  [{ match, on, off, color }]        emissive materials driven by the ignition
 *   materialTweaks [{ match, set }]            per-material corrections
 *   wheels  [{ node | match, static, driven }] wheel nodes; `static` children do not spin
 *   drive   'rwd' | 'fwd' | 'awd'              used when a wheel has no explicit `driven`
 *   spinWith [RegExp]                          extra parts (brake discs) glued to the nearest wheel
 */
export class CarRig {
  constructor(config, gltf, { maxAnisotropy = 1, keepWheelSamples = false, blurCopies = 1 } = {}) {
    this.config = config;
    this.keepWheelSamples = keepWheelSamples; // development checks only
    // sub-frame copies of a spinning wheel (1 = no motion blur)
    this.blurCopies = SPIN_BLUR_COPIES.includes(blurCopies) ? blurCopies : 1;
    this.blurActive = this.blurCopies; // how many of them are in use (the stage lowers it on slow machines)
    this._spinPhase = { value: 0 };
    this._spinFrame = 0;
    this._random = 0x2f6e2b1;
    this.root = new Group();
    this.root.name = `car:${config.id}`;
    // stance: static pitch / height that puts all four tyres on the floor
    this.stance = new Group();
    this.root.add(this.stance);
    this.body = new Group();
    this.stance.add(this.body);
    this.wheels = [];
    this.paintMaterials = [];
    this.lights = [];
    this._materials = new Set();

    this._paintFrom = new Color();
    this._paintTo = new Color();
    this._paintT = 1;

    // Body reaction springs (angles in radians).
    this._roll = 0;
    this._rollVel = 0;
    this._pitch = 0;
    this._pitchVel = 0;
    this._lightLevel = 0;
    this._lightGoal = 0;
    this._steer = 0;

    this._build(gltf.scene, maxAnisotropy);
  }

  _build(model, maxAnisotropy) {
    const cfg = this.config;
    const m = cfg.model;

    // Drop alternative parts first, so they neither render nor count in the bounds.
    const hide = asList(cfg.hide);
    if (hide.length) {
      const doomed = [];
      model.traverse((o) => {
        if (hide.some((re) => re.test(o.name))) doomed.push(o);
      });
      for (const o of doomed) {
        o.traverse((c) => c.isMesh && c.geometry.dispose());
        o.removeFromParent();
      }
    }

    model.rotation.y = m.yaw ?? 0;
    model.scale.setScalar(m.scale ?? 1);
    this.body.add(model);
    this.root.updateMatrixWorld(true);

    // Normalise: real length if given, wheels on the floor, centred on the turntable axis.
    _box.setFromObject(model, true);
    if (m.length) {
      const k = m.length / (_box.max.z - _box.min.z);
      model.scale.multiplyScalar(k);
      this.root.updateMatrixWorld(true);
      _box.setFromObject(model, true);
    }
    const centre = _box.getCenter(_v);
    model.position.x -= centre.x;
    model.position.z -= centre.z;
    model.position.y -= _box.min.y;
    this.root.updateMatrixWorld(true);
    _box.setFromObject(model, true);

    this.size = _box.getSize(new Vector3());
    this.fitRadius = 0.5 * Math.hypot(this.size.z, this.size.y);

    this._setupMaterials(model, maxAnisotropy);
    this._setupWheels(model);
  }

  _setupMaterials(model, maxAnisotropy) {
    const cfg = this.config;
    const glassRules = asList(cfg.glass);
    const glassCache = new Map();
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = false;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      list.forEach((mat, i) => {
        const rule = glassRules.find((r) => r.match.test(mat.name));
        if (rule) {
          // Real transmission renders the scene twice; a thin tinted clear coat reads the same on a car.
          if (!glassCache.has(mat)) {
            const glass = new MeshPhysicalMaterial({
              name: mat.name,
              color: new Color(rule.tint ?? '#1b2126'),
              metalness: 0,
              roughness: 0.04,
              transparent: true,
              opacity: rule.opacity ?? 0.42,
              depthWrite: false,
              side: mat.side,
              envMapIntensity: 1.25,
            });
            glassCache.set(mat, glass);
            mat.dispose();
          }
          const glass = glassCache.get(mat);
          if (Array.isArray(o.material)) o.material[i] = glass;
          else o.material = glass;
          o.renderOrder = rule.order ?? 3;
          o.castShadow = false;
          this._materials.add(glass);
          return;
        }
        if (this._materials.has(mat)) return;
        this._materials.add(mat);
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'clearcoatNormalMap']) {
          if (mat[key]) mat[key].anisotropy = maxAnisotropy;
        }
        // Exported game materials often carry roughness 0: a perfect mirror that aliases badly.
        if (mat.roughness !== undefined && mat.roughness < 0.045 && !mat.roughnessMap) mat.roughness = 0.045;
        if (matches(mat.name, cfg.paint?.match)) {
          this.paintMaterials.push(mat);
          // Metal-flake normal maps sparkle (specular aliasing) at show distance: keep only a hint.
          if (mat.normalMap && cfg.paint.flake !== undefined) mat.normalScale.setScalar(cfg.paint.flake);
        }
        for (const tweak of cfg.materialTweaks ?? []) {
          if (matches(mat.name, tweak.match)) {
            for (const [key, value] of Object.entries(tweak.set)) {
              if (mat[key] && mat[key].isColor) mat[key].set(value);
              else mat[key] = value;
            }
          }
        }
        for (const light of cfg.lights ?? []) {
          if (matches(mat.name, light.match)) {
            if (light.color) mat.emissive.set(light.color);
            this.lights.push({ mat, on: light.on, off: light.off ?? 0 });
            mat.emissiveIntensity = light.off ?? 0;
          }
        }
      });
    });
    if (this.paintMaterials.length) {
      this._paintTo.copy(this.paintMaterials[0].color);
      this._paintFrom.copy(this._paintTo);
    }
  }

  _setupWheels(model) {
    const cfg = this.config;
    const nodes = [];
    for (const w of cfg.wheels) {
      if (w.node) {
        const node = model.getObjectByName(w.node);
        if (node) nodes.push({ node, w });
        else console.error(`[car] wheel node "${w.node}" not found in ${cfg.id}`);
      } else if (w.match) {
        model.traverse((o) => {
          if (w.match.test(o.name) && !nodes.some((n) => n.node === o)) nodes.push({ node: o, w });
        });
      }
    }

    for (const { node, w } of nodes) {
      const parts = (node.children.length ? [...node.children] : [node]).filter((c) => !matches(c.name, w.static));
      this._addWheel(parts, node.name, w.driven);
    }

    // Models whose four wheels are merged into shared meshes: cut them into corners first.
    const merged = asList(cfg.mergedWheels);
    if (merged.length) {
      const meshes = [];
      model.traverse((o) => {
        if (!o.isMesh) return;
        for (let p = o; p && p !== model; p = p.parent) {
          if (merged.some((re) => re.test(p.name))) {
            meshes.push(o);
            break;
          }
        }
      });
      const corners = [[], [], [], []];
      for (const mesh of meshes) {
        for (const piece of splitByCorner(mesh, this.root)) corners[piece.corner].push(piece.mesh);
      }
      for (let corner = 0; corner < 4; corner++) {
        if (corners[corner].length) this._addWheel(corners[corner], `corner${corner}`);
      }
    }

    // Parts that turn with a wheel but live elsewhere in the model (brake discs).
    const extra = asList(cfg.spinWith);
    if (extra.length && this.wheels.length) {
      const loose = [];
      model.traverse((o) => {
        if (extra.some((re) => re.test(o.name))) loose.push(o);
      });
      for (const o of loose) {
        _box.setFromObject(o, true);
        const c = this.root.worldToLocal(_box.getCenter(new Vector3()));
        let best = this.wheels[0];
        for (const w of this.wheels) if (w.pivot.position.distanceToSquared(c) < best.pivot.position.distanceToSquared(c)) best = w;
        best.spinner.attach(o);
      }
      // The late arrivals get the same centring as the wheel's own parts.
      for (const w of this.wheels) w.trued.push(...this._trueParts(w.spinner));
    }

    this.wheelRadius = this.wheels.length ? this.wheels.reduce((s, w) => s + w.radius, 0) / this.wheels.length : 0.33;
    this._groundWheels();
    if (this.blurCopies > 1) this._setupSpinBlur(this.blurCopies);
  }

  /**
   * Sub-frame copies of every driven wheel (see spinBlur.js). They stay hidden, and cost nothing,
   * until the wheel turns fast enough for its patterns to jump between frames.
   */
  _setupSpinBlur(copies) {
    for (const w of this.wheels) {
      if (!w.driven) continue;
      const bins = { value: 1 };
      const variants = new Map(); // source material -> its copies, one per bin
      const variant = (source, k) => {
        let list = variants.get(source);
        if (!list) {
          list = [];
          const lit = this.lights.filter((l) => l.mat === source);
          for (let i = 0; i < copies; i++) {
            const m = spinBlurMaterial(source, { uSpinBins: bins, uSpinBin: { value: i }, uSpinPhase: this._spinPhase });
            list.push(m);
            this._materials.add(m);
            // Paint and lamp changes must reach the copies too.
            if (this.paintMaterials.includes(source)) this.paintMaterials.push(m);
            for (const l of lit) this.lights.push({ ...l, mat: m });
          }
          variants.set(source, list);
        }
        return list[k];
      };
      const dress = (object, k) =>
        object.traverse((o) => {
          if (!o.isMesh) return;
          o.material = Array.isArray(o.material) ? o.material.map((m) => variant(m, k)) : variant(o.material, k);
        });
      // Clone first (the clones still carry the source materials), then dress every copy.
      const ghosts = [];
      for (let k = 1; k < copies; k++) {
        const ghost = w.spinner.clone(true);
        ghost.name = `${w.spinner.name}:blur${k}`;
        ghost.visible = false;
        ghost.traverse((o) => {
          if (o.isMesh) o.castShadow = false;
        });
        w.pivot.add(ghost);
        dress(ghost, k);
        ghosts.push(ghost);
      }
      dress(w.spinner, 0);
      w.blur = { bins, ghosts, copies, live: false };
    }
  }

  _blurOff(w) {
    w.blur.live = false;
    w.blur.bins.value = 1;
    for (const g of w.blur.ghosts) g.visible = false;
  }

  /** Small deterministic generator: the blur jitter needs no better, and captures stay repeatable. */
  _rand() {
    this._random = (Math.imul(this._random, 1664525) + 1013904223) >>> 0;
    return this._random / 4294967296;
  }

  /**
   * The floor mirror draws each wheel once, sharp: its picture is dim and blurred already, so the
   * sub-frame copies would only cost triangles there.
   */
  setMirrorPass(on) {
    for (const w of this.wheels) {
      const b = w.blur;
      if (!b || !b.live) continue;
      b.bins.value = on ? 1 : this.blurActive;
      for (let k = 0; k < b.ghosts.length; k++) b.ghosts[k].visible = !on && k < this.blurActive - 1;
    }
  }

  /** Use fewer (or again all) sub-frame copies; 1 switches the motion blur off. */
  setBlurCopies(n) {
    this.blurActive = Math.max(1, Math.min(this.blurCopies, SPIN_BLUR_COPIES.includes(n) ? n : 1));
    for (const w of this.wheels) if (w.blur && w.blur.live) this._blurOff(w);
  }

  /** True while at least one wheel is drawn with its sub-frame copies. */
  get blurLive() {
    return this.wheels.some((w) => w.blur && w.blur.live);
  }

  /**
   * One wheel = an axle frame (pivot) placed on the wheel's real centre and turned so its local X
   * is the wheel's own axis (camber and toe included), with a spinner inside that only ever
   * rotates about that X. Spinning about the car's sideways axis instead makes a cambered wheel
   * wobble in and out.
   */
  _addWheel(parts, name, drivenOverride) {
    const points = collectPoints(parts, this.root);
    const fit = fitWheel(points);

    const pivot = new Group();
    pivot.name = `axle:${name}`;
    pivot.position.copy(fit.centre); // root space; the stance group is still identity here
    pivot.quaternion.setFromUnitVectors(X_AXIS, fit.axle);
    const spinner = new Group();
    spinner.name = `spin:${name}`;
    pivot.add(spinner);
    this.stance.add(pivot);
    pivot.updateMatrixWorld(true);
    for (const p of parts) spinner.attach(p);
    const trued = this._trueParts(spinner);

    // The car faces +Z: a wheel behind the centre is a rear wheel.
    const rear = pivot.position.z < 0;
    const drive = this.config.drive ?? 'rwd';
    const driven = drivenOverride ?? (drive === 'awd' || (drive === 'rwd' ? rear : !rear));
    this.wheels.push({
      pivot,
      spinner,
      radius: fit.radius,
      bottom: fit.bottom,
      camberDeg: fit.camberDeg,
      toeDeg: fit.toeDeg,
      pattern: spokeCount(points, fit), // { spokes, finest }
      trued,
      driven,
      front: !rear,
      rest: pivot.quaternion.clone(), // the axle as built: steering turns from here
      angle: 0,
      samples: this.keepWheelSamples ? points : null,
    });
  }

  /**
   * Put every ring-shaped part of a wheel (brake disc, tyre, rim lip) exactly on the axle.
   * Models are sometimes drawn with a disc a few centimetres off the wheel centre; that is
   * invisible while parked, but the disc swings around the hub as soon as the wheel turns.
   * Spoke sets and bolt circles are left alone: their centre is already their pattern's centre.
   * @returns {{part:string, mm:number}[]} what was moved, for the checks
   */
  _trueParts(spinner) {
    const moved = [];
    const meshes = [];
    spinner.traverse((o) => o.isMesh && meshes.push(o));
    const origin = new Vector3();
    const shifted = new Vector3();
    for (const mesh of meshes) {
      const p = partOnAxle(mesh, spinner);
      const off = Math.hypot(p.offY, p.offZ);
      if (!p.round || off < 0.0015) continue;
      // The correction is known in spinner space; apply it in the mesh's parent space.
      const parent = mesh.parent;
      parent.updateWorldMatrix(true, false);
      spinner.localToWorld(origin.set(0, 0, 0));
      spinner.localToWorld(shifted.set(0, -p.offY, -p.offZ));
      parent.worldToLocal(origin);
      parent.worldToLocal(shifted);
      mesh.position.add(shifted.sub(origin));
      mesh.updateMatrixWorld(true);
      moved.push({ part: mesh.name, mm: +(off * 1000).toFixed(1) });
    }
    return moved;
  }

  /**
   * Models are not always drawn with all four tyres on one plane (and aero parts may hang lower
   * than the tyres). Pitch and lift the whole car so both axles touch the floor.
   */
  _groundWheels() {
    const front = this.wheels.filter((w) => w.pivot.position.z > 0);
    const rear = this.wheels.filter((w) => w.pivot.position.z <= 0);
    if (!front.length || !rear.length) return;
    const bottom = (list) => Math.min(...list.map((w) => w.bottom)); // lowest tyre vertex, measured
    const mean = (list) => list.reduce((s, w) => s + w.pivot.position.z, 0) / list.length;
    const yF = bottom(front);
    const yR = bottom(rear);
    const zF = mean(front);
    const zR = mean(rear);
    // Small-angle pitch about X: y' = y - z * angle. Solve for equal tyre bottoms.
    const angle = MathUtils.clamp((yF - yR) / (zF - zR), -0.035, 0.035);
    this.stance.rotation.x = angle;
    this.stance.position.y = -(yF - zF * angle);
    this.stance.updateMatrixWorld(true);
    this.groundFix = { pitchDeg: MathUtils.radToDeg(angle), lift: this.stance.position.y };
  }

  /** Colour change eased over a short time (hex is sRGB). */
  setPaint(hex, immediate = false) {
    if (!this.paintMaterials.length) return;
    this._paintFrom.copy(this.paintMaterials[0].color);
    this._paintTo.set(hex);
    this._paintT = immediate ? 1 : 0;
    if (immediate) for (const m of this.paintMaterials) m.color.copy(this._paintTo);
  }

  setLights(on) {
    this._lightGoal = on ? 1 : 0;
  }

  /** Kick the body: the starter and the first combustion strokes rock the car on its mounts. */
  kick(roll, pitch = 0) {
    this._rollVel += roll;
    this._pitchVel += pitch;
  }

  /**
   * @param {number} dt seconds (already clamped)
   * @param {{wheelOmega:number, rollTorque:number, accel:number, viewer?:Vector3, rolling?:boolean,
   *        steer?:number, lateral?:number}} s physical state from the drivetrain, plus the camera
   *        position (world) when the caller has one. On the street the car really moves:
   *        `rolling` turns all four wheels, `steer` (radians, + to the car's left) turns the
   *        front ones, `lateral` (g, + to the left) leans the body out of the bend.
   * @returns {boolean} true while anything is still moving
   */
  update(dt, s, reducedMotion = false) {
    let active = false;

    // Wheels. A rim that turns more than half a spoke period per frame appears to run backwards,
    // so the turn per frame saturates below that: 0.3 of a period drawn sharp, 0.4 with the
    // sub-frame copies (their streaks make the direction unmistakable).
    // On the street the driven wheels can turn faster than the road (wheelspin) and the rear ones
    // stop under the handbrake.
    const driveOmega = s.driveOmega ?? s.wheelOmega;
    const lock = s.rearLock ?? 0;
    if (Math.abs(s.wheelOmega) > 1e-3 || Math.abs(driveOmega) > 1e-3) {
      // Rotate which pixels hold which copy, so every pixel shows every copy in turn.
      const copies = this.blurActive;
      this._spinFrame = (this._spinFrame + 1) % copies;
      this._spinPhase.value = (this._spinFrame * 16) / copies;
      // Wheels on the far side of the body show no face to the camera: one copy is enough there.
      const viewerX = s.viewer ? this.root.worldToLocal(_v.copy(s.viewer)).x : 0;
      for (const w of this.wheels) {
        if (!w.driven && !s.rolling) continue;
        const side = w.pivot.position.x;
        const b = copies < 2 || viewerX * Math.sign(side) < -Math.abs(side) ? null : w.blur;
        // Both sides keep the same rate, so the car never shows two wheel speeds at once.
        const limit = ((w.blur && copies > 1 ? 0.4 : 0.3) * TAU) / (w.pattern.spokes || 10);
        const omega = (w.driven ? driveOmega : s.wheelOmega) * (w.front ? 1 : 1 - lock);
        const step = limit * Math.tanh((omega * dt) / limit);
        w.angle = (w.angle + step) % TAU;
        if (b && Math.abs(step) > BLUR_FROM) {
          // One copy per equal slice of the arc travelled this frame, jittered inside its slice.
          b.live = true;
          b.bins.value = copies;
          w.spinner.rotation.x = w.angle - (step * this._rand()) / copies;
          for (let k = 0; k < b.ghosts.length; k++) {
            const used = k < copies - 1;
            b.ghosts[k].visible = used;
            if (used) b.ghosts[k].rotation.x = w.angle - (step * (k + 1 + this._rand())) / copies;
          }
        } else {
          if (w.blur && w.blur.live) this._blurOff(w);
          w.spinner.rotation.x = w.angle;
        }
      }
      active = true;
    } else {
      for (const w of this.wheels) {
        if (!w.blur || !w.blur.live) continue;
        this._blurOff(w);
        w.spinner.rotation.x = w.angle;
        active = true; // one clean frame after the last blurred one
      }
    }

    // Steering: the front axles turn about the car's vertical.
    const steer = s.steer ?? 0;
    if (steer !== this._steer) {
      this._steer = steer;
      _steerQuat.setFromAxisAngle(_up, steer);
      for (const w of this.wheels) if (w.front) w.pivot.quaternion.copy(w.rest).premultiply(_steerQuat);
      active = true;
    }

    // Body reactions: a damped spring toward the torque / squat targets. On the street the body
    // rides its springs as a road car does: it rolls out of a bend, dives under the brakes and
    // squats under the throttle by its own amounts (`suspension` in cars.js, degrees a g: a soft
    // family saloon five and a half of roll, a sports coupe under four, a supercar under three),
    // on springs of 1.4 Hz in roll and 1.6 Hz in pitch that settle with a little overshoot. On
    // the show floor it only rocks on its engine mounts.
    const street = !!s.rolling;
    const susp = this.config.suspension ?? {};
    const rollPerG = MathUtils.degToRad(susp.roll ?? 3.5);
    const lean = MathUtils.clamp(s.lateral ?? 0, -1.4, 1.4) * (street ? rollPerG : 0.036);
    const ax = MathUtils.clamp((s.accel ?? 0) / 9.81, -1.2, 1.2);
    const dive = MathUtils.degToRad(susp.dive ?? 1.8);
    const squat = MathUtils.degToRad(susp.squat ?? 1.2);
    const pitchBy = street ? (ax < 0 ? dive : squat) : 0.011;
    const rollGoal = reducedMotion ? 0 : MathUtils.clamp(s.rollTorque, -1, 1) * 0.007 + lean;
    const pitchGoal = reducedMotion ? 0 : -ax * pitchBy;
    const kr = street ? 77 : 190;
    const cr = street ? 10.5 : 15; // 0.6 of critical: a quick left-right settles, it does not rock
    const kp = street ? 101 : 190;
    const cp = street ? 9 : 15;
    this._rollVel += (kr * (rollGoal - this._roll) - cr * this._rollVel) * dt;
    this._roll += this._rollVel * dt;
    this._pitchVel += (kp * (pitchGoal - this._pitch) - cp * this._pitchVel) * dt;
    this._pitch += this._pitchVel * dt;
    if (Math.abs(this._roll - rollGoal) + Math.abs(this._rollVel) + Math.abs(this._pitch - pitchGoal) + Math.abs(this._pitchVel) > 1e-5) {
      active = true;
    } else {
      this._roll = rollGoal;
      this._pitch = pitchGoal;
      this._rollVel = this._pitchVel = 0;
    }
    this.body.rotation.z = this._roll;
    this.body.rotation.x = this._pitch;
    // about the roll and pitch centres, 0.4 m up between the axles, not about the floor: the
    // body leans over its wheels instead of sliding off them
    _v.copy(BODY_PIVOT).applyEuler(this.body.rotation);
    this.body.position.copy(BODY_PIVOT).sub(_v);

    if (this._paintT < 1) {
      this._paintT = Math.min(this._paintT + dt / 0.45, 1);
      const e = this._paintT * this._paintT * (3 - 2 * this._paintT);
      for (const m of this.paintMaterials) m.color.lerpColors(this._paintFrom, this._paintTo, e);
      active = true;
    }

    if (Math.abs(this._lightLevel - this._lightGoal) > 1e-3) {
      this._lightLevel = MathUtils.damp(this._lightLevel, this._lightGoal, 9, dt);
      active = true;
    } else {
      this._lightLevel = this._lightGoal;
    }
    for (const l of this.lights) l.mat.emissiveIntensity = l.off + (l.on - l.off) * this._lightLevel;

    return active;
  }

  dispose() {
    this.root.traverse((o) => {
      if (o.isMesh) o.geometry.dispose();
    });
    for (const m of this._materials) {
      for (const value of Object.values(m)) {
        if (value && value.isTexture) value.dispose();
      }
      m.dispose();
    }
    this.root.removeFromParent();
  }
}
