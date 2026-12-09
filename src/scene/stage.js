import {
  WebGLRenderer,
  Scene,
  PerspectiveCamera,
  SRGBColorSpace,
  NeutralToneMapping,
  PCFShadowMap,
  Timer,
  Vector3,
  Box3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createEnvironment } from './environment.js';
import { CameraRig } from './cameraRig.js';
import { CarRig } from './carRig.js';
import { assetUrl, withRetry } from '../assetUrl.js';

const MAX_DT = 1 / 20;
const MAX_REAL_DT = 1.0;

/**
 * 'high' adds the floor mirror, the 2k light probe and wheel motion blur. The choice follows the
 * device, never the window: a small window on a strong computer still gets the full picture.
 * `?quality=low|high` overrides it.
 */
function pickQuality() {
  const forced = new URLSearchParams(window.location.search).get('quality');
  if (forced === 'low' || forced === 'high') return forced;
  const phone = window.matchMedia('(pointer: coarse)').matches && Math.min(window.screen.width, window.screen.height) < 700;
  const weak = (navigator.deviceMemory ?? 8) < 4 || (navigator.hardwareConcurrency ?? 8) < 4;
  return phone || weak ? 'low' : 'high';
}

/**
 * The show floor: renderer, real-photo environment, platform, one car, camera rig.
 * Renders on demand: a frame is drawn only while something moves.
 */
export class Stage {
  constructor(container) {
    this.container = container;
    this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.quality = pickQuality();

    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'Car Show: the 3D picture');
    container.appendChild(canvas);
    this.canvas = canvas;

    // NeutralToneMapping keeps the paint colours true; MSAA handles the edges (no composer).
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    // The scene is static between car swaps: the shadow map is redrawn only when asked.
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    // A software rasteriser cannot carry the extras, whatever the device claims.
    const gl = this.renderer.getContext();
    const names = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = names ? String(gl.getParameter(names.UNMASKED_RENDERER_WEBGL)) : '';
    if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) this.quality = 'low';
    // A laptop's built-in graphics (Chrome on Windows often runs on it even when the laptop has
    // a discrete card): the street ride takes a lighter load there.
    this.gpu = gpu;
    this.gpuWeak = /intel|uhd|iris|mali|adreno|powervr|videocore|radeon\(tm\) graphics|vega \d+ graphics|apple gpu|swiftshader|llvmpipe|software|basic render/i.test(gpu);
    // the ride may hold the picture below the screen's own pixel density (see Ride)
    this.pixelCap = Infinity;
    // the street ride's own finishing passes (src/ride/post.js), when the card can carry them
    this.post = null;
    // Wheel motion blur: sub-frame copies per spinning wheel (`?blur=1|2|4|8|16` overrides).
    const blur = Number(new URLSearchParams(window.location.search).get('blur'));
    this.blurCopies = blur || (this.quality === 'high' ? 8 : 1);
    this._blurLoad = { mean: 0, slow: 0 };

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(32, 1, 0.25, 220);
    this.rig = new CameraRig(this.camera, canvas);
    this.rig.reducedMotion = this.reducedMotion;
    this.rig.onChange = () => this.invalidate();

    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);

    this.car = null;
    this.env = null;
    this.onFrame = null; // (dt) => physical state for the car
    this.ride = null; // the street ride, while the car is out of the hall (it owns the camera then)
    this._needsRender = true;
    this._running = false;
    this._insets = { left: 0, right: 0, top: 0, bottom: 0 };
    this.frozen = false;

    this.timer = new Timer();
    this.timer.connect(document);

    this._resizeObserver = new ResizeObserver(() => this._resize());
    this._resizeObserver.observe(container);
    this._resize();

    this._onLost = (e) => {
      e.preventDefault();
      this.renderer.setAnimationLoop(null);
    };
    this._onRestored = () => {
      this._needsRender = true;
      if (this._running) this.renderer.setAnimationLoop((t) => this._frame(t));
    };
    canvas.addEventListener('webglcontextlost', this._onLost);
    canvas.addEventListener('webglcontextrestored', this._onRestored);
  }

  async init(onProgress) {
    this.env = await createEnvironment({
      renderer: this.renderer,
      scene: this.scene,
      quality: this.quality,
      onProgress,
    });
    // While the floor mirror draws its picture the wheels need only one copy each.
    this.env.onMirrorPass = (on) => this.car?.setMirrorPass(on);
  }

  /** Load a car, swap it onto the platform and warm its shaders before it is shown. */
  async setCar(config, onProgress) {
    const gltf = await withRetry(() =>
      this.loader.loadAsync(assetUrl(config.model.url), (e) => {
        if (e.total) onProgress?.(e.loaded / e.total);
      }),
    );
    const next = new CarRig(config, gltf, {
      maxAnisotropy: this.renderer.capabilities.getMaxAnisotropy(),
      keepWheelSamples: import.meta.env.DEV,
      blurCopies: this.quality === 'high' ? Math.max(this.blurCopies, 8) : this.blurCopies,
    });
    next.setBlurCopies(this.blurCopies);
    next.root.rotation.y = config.model.heading ?? 0;

    this.car?.dispose();
    this.car = next;
    this.scene.add(next.root);
    this.env.contact.setFootprint(next.size.x, next.size.z);
    this.env.contact.rotation.z = next.root.rotation.y;

    this._fit();
    // The camera may come close, but never inside the bodywork (near plane plus a hand's width).
    this.rig.keepOut = new Box3().setFromObject(next.root).expandByScalar(0.32);
    await this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.shadowMap.needsUpdate = true;
    this.invalidate();
    return next;
  }

  /** Shots are stored relative to the car; resolve one for the current car and platform. */
  resolveShot(shot) {
    const heading = this.car?.root.rotation.y ?? 0;
    if (shot.wheel && this.car?.wheels.length) {
      // The wheel that turns, on the car's left: the front one when it is driven.
      const left = this.car.wheels.filter((w) => w.pivot.position.x > 0);
      const pick = left.find((w) => w.driven && w.pivot.position.z > 0) ?? left.find((w) => w.driven) ?? left[0] ?? this.car.wheels[0];
      const rear = pick.pivot.position.z < 0;
      return {
        theta: (rear ? Math.PI - shot.theta : shot.theta) + heading,
        phi: shot.phi,
        radius: shot.radius,
        target: pick.pivot.getWorldPosition(new Vector3()),
      };
    }
    const size = this.car?.size ?? new Vector3(2, 1.3, 4.5);
    const t = shot.target ?? [0, 0.5, 0];
    const target = new Vector3(t[0] * size.x, t[1] * size.y, t[2] * size.z);
    target.applyAxisAngle(new Vector3(0, 1, 0), heading);
    return { theta: shot.theta + heading, phi: shot.phi, radius: shot.radius, target };
  }

  /**
   * Keep the car clear of the panels: CSS pixels the interface takes on each side. The picture
   * is centred in what is left, and the camera backs off when that space is narrow.
   */
  setInsets({ left = 0, right = 0, top = 0, bottom = 0 }) {
    const i = this._insets;
    if (left === i.left && right === i.right && top === i.top && bottom === i.bottom) return;
    this._insets = { left, right, top, bottom };
    this._applyViewOffset();
    this._fit();
    this.invalidate();
  }

  _applyViewOffset() {
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    const { left, right, top, bottom } = this._insets;
    // On the street the picture fills the window; it is only raised so that the car, which the
    // camera keeps low in the frame, stands above the dial (by a sixth of the height at most:
    // the sky and the street ahead keep their share).
    const dx = this.ride ? 0 : Math.round((left - right) / 2);
    const dy = this.ride ? Math.round(Math.min(bottom / 2, h * 0.16)) : Math.round((bottom - top) / 2);
    if (dx !== 0 || dy !== 0) {
      // Keep the lens, move the principal point: the car shifts without perspective distortion.
      this.camera.setViewOffset(w, h, -dx, dy, w, h);
    } else {
      this.camera.clearViewOffset();
    }
    this.camera.updateProjectionMatrix();
  }

  /** Reference camera distance for the current car, viewport and free space. */
  _fit() {
    if (!this.car) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    const { left, right, top, bottom } = this._insets;
    const free = {
      x: Math.min(1, Math.max(0.3, (w - left - right) / w)),
      y: Math.min(1, Math.max(0.15, (h - top - bottom) / h)),
    };
    this.rig.setFit(this.car.fitRadius, this.camera.aspect, free, this.car.size.y / 2);
  }

  start() {
    this._running = true;
    this.renderer.setAnimationLoop((t) => this._frame(t));
  }

  invalidate() {
    this._needsRender = true;
  }

  _frame(time) {
    this.timer.update(time);
    // Visual springs take a clamped step; the simulation gets real time (it sub-steps itself),
    // so the tachometer stays locked to the sound even when frames are slow.
    const real = Math.min(this.timer.getDelta(), MAX_REAL_DT);
    const dt = Math.min(real, MAX_DT);
    let active = true; // the street is always in motion
    if (!this.ride) {
      this.rig.update(dt);
      active = this.rig.busy;
    }
    if (this.car && this.onFrame) {
      const state = this.onFrame(real);
      state.viewer = this.camera.position;
      if (state.active) active = true;
      if (this.car.update(dt, state, this.reducedMotion)) active = true;
      this._watchBlurCost(real);
    }
    this.ride?.afterCar(dt, real);
    if (active || this._needsRender) {
      this._draw();
      this._needsRender = false;
    }
  }

  /**
   * The wheel blur must never cost the frame rate. If frames run slow while it is on, halve the
   * number of copies (8, 4, 2, off) and keep the lower setting for the rest of the visit.
   */
  _watchBlurCost(real) {
    const load = this._blurLoad;
    // Gaps above 100 ms are a hidden or throttled tab, not a slow GPU.
    if (this.blurCopies < 2 || !this.car.blurLive || real <= 0 || real > 0.1) return;
    load.mean = load.mean ? load.mean + (real - load.mean) * 0.1 : real;
    load.slow = load.mean > 1 / 42 ? load.slow + 1 : 0;
    if (load.slow < 45) return;
    this.blurCopies = this.blurCopies > 2 ? this.blurCopies / 2 : 1;
    this.car.setBlurCopies(this.blurCopies);
    load.mean = 0;
    load.slow = 0;
  }

  _draw() {
    if (this.post && this.ride) this.post.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /** Hold the picture at or below this pixel density (Infinity: the screen's own). */
  setPixelCap(cap) {
    if (cap === this.pixelCap) return;
    this.pixelCap = cap;
    this._resize();
  }

  /** Draw one frame right now (used by captures and after state jumps). */
  renderNow() {
    this._draw();
    this._needsRender = false;
  }

  _resize() {
    if (this.frozen) return; // dev captures pin an exact output size
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2, this.pixelCap));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this._applyViewOffset();
    this.camera.updateProjectionMatrix();
    this._fit();
    this.invalidate();
  }

  dispose() {
    this._running = false;
    this.renderer.setAnimationLoop(null);
    this._resizeObserver.disconnect();
    this.timer.dispose();
    this.rig.dispose();
    this.car?.dispose();
    this.env?.dispose();
    this.canvas.removeEventListener('webglcontextlost', this._onLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onRestored);
    this.renderer.dispose();
    this.canvas.remove();
  }
}
