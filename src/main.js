import { Stage } from './scene/stage.js';
import { CARS, SHOTS, SHOT_ORDER } from './cars.js';
import { Drivetrain } from './sim/drivetrain.js';
import { EngineAudio, loadSoundSet } from './audio/engineAudio.js';
import { Hud } from './ui/hud.js';
import { assetUrl } from './assetUrl.js';

// Sound set manifests are produced by tools/audio/build.mjs.
const SOUND_SETS = import.meta.glob('./audio/sets/*.json', { eager: true, import: 'default' });
const soundSet = (id) => SOUND_SETS[`./audio/sets/${id}.json`];

const $ = (id) => document.getElementById(id);
const SIM_STEP = 1 / 120;
const approach = (x, target, rate, dt) => x + (target - x) * (1 - Math.exp(-rate * dt));

function setProgress(fraction, text) {
  $('loader-fill').style.transform = `scaleX(${Math.min(Math.max(fraction, 0), 1)})`;
  if (text) $('loader-text').textContent = text;
}

function supportsWebGL() {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

class App {
  constructor() {
    this.stage = new Stage($('stage'));
    this.audio = new EngineAudio();
    this.index = 0;
    this.config = null;
    this.car = null;
    this.sim = null;
    this.sounds = null;
    this.throttleTarget = 0;
    this.view = 'hero';
    this.muted = false;
    this.busy = false;
    this._hornHeld = false;
    this.ride = null; // the street ride (src/ride), loaded the first time it is asked for

    this.hud = new Hud($('ui'), {
      onStartStop: () => this.toggleEngine(),
      onThrottle: (v) => this.setThrottle(v),
      onBrake: (v) => {
        if (this.ride?.active) this.ride.input.brake = v;
        else if (this.sim) this.sim.brake = v;
      },
      onShift: (dir) => (this.ride?.active ? this.rideShift(dir) : this.shift(dir)),
      onClutch: (on) => this.ride && (this.ride.input.clutch = on),
      onRewind: () => {
        if (!this.ride?.active) return;
        const back = this.ride.rewind();
        this.hud.toast(back ? `Orqaga o‘rash · ${back.toFixed(1)} s` : 'Yo‘lga qaytarildi');
      },
      onLook: (dir) => this.ride?.active && this.ride.look(dir),
      onMap: () => this.ride?.active && this.ride.toggleMap?.(),
      onTelemetry: () => {
        if (!this.ride?.active) return;
        this.ride.showTelemetry = !this.ride.showTelemetry;
        if (!this.ride.showTelemetry) this.hud.ride.telemetry(null);
      },
      onEscape: () => this.ride?.active && (this.ride.mapView?.open ? this.ride.closeMap() : this.ride.toggleSettings?.()),
      onSettings: () => this.ride?.active && this.ride.toggleSettings?.(),
      onGearbox: () => {
        if (!this.ride?.active) return;
        this.ride.manual = !this.ride.manual;
        this.hud.toast(this.ride.manual ? 'Mexanik uzatma: E yuqoriga, Q pastga' : 'Avtomat uzatma');
      },
      onRide: () => this.toggleRide(),
      onSteer: (v) => this.ride && (this.ride.input.steer = v),
      onCamera: () => this.ride?.active && this.hud.toast(`Kamera: ${this.ride.nextView()}`),
      onReset: () => this.ride?.active && this.ride.reset(),
      onHandbrake: (v) => this.ride && (this.ride.input.handbrake = v),
      onDrift: () => {
        if (!this.ride?.active) return;
        const on = this.ride.toggleDrift();
        this.hud.setDrift(on);
        this.hud.toast(on ? 'Drift rejimi: yoqildi · Space qo‘l tormozi, gaz va rul bilan sirpaning' : 'Drift rejimi: o‘chirildi');
      },
      onHorn: (on) => this.horn(on),
      onView: (name) => this.setView(name),
      onPaint: (i) => this.setPaint(i),
      onMute: () => this.toggleMute(),
      onCar: (dir) => !this.ride?.active && this.loadCar((this.index + dir + CARS.length) % CARS.length),
    });

    this.stage.onFrame = (dt) => this.frame(dt);
    document.addEventListener('visibilitychange', () => this.audio.setSuspended(document.hidden));
    this._layout = new ResizeObserver(() => this.applyInsets());
    this._layout.observe($('ui'));
  }

  async init() {
    setProgress(0.06, 'Ko‘rgazma zali yuklanmoqda…');
    await this.stage.init(() => setProgress(0.3));
    const wanted = new URLSearchParams(location.search).get('car');
    const start = Math.max(0, CARS.findIndex((c) => c.id === wanted));
    await this.loadCar(start, true);
    this.stage.start();
    setProgress(1, 'Tayyor');
    $('loader').classList.add('is-hidden');
    $('ui').classList.add('is-ready');
    const q = new URLSearchParams(location.search);
    if (q.get('race') || q.get('ride') === '1') this.toggleRide();
  }

  /** Out to the street, or back to the hall. The city loads the first time. */
  async toggleRide() {
    if (this.busy || !this.car) return;
    const url = new URL(window.location.href);
    if (this.ride?.active) {
      this.ride.exit();
      this.hud.setMode('show');
      url.searchParams.delete('ride');
      url.searchParams.delete('race');
      window.history.replaceState(null, '', url);
      this.applyInsets();
      this.setView(this.view);
      return;
    }
    this.busy = true;
    const loader = $('loader');
    const pressed = performance.now();
    loader.classList.remove('is-hidden');
    setProgress(0.04, 'Trassa yuklanmoqda…');
    try {
      // the game: a race track (the street ride of Samarkand is kept in src/ride for its parts)
      const { Race } = await import('./game/race.js');
      this.ride ??= new Race(this, new URLSearchParams(location.search).get('race') || 'port');
      await this.ride.load((f) => setProgress(0.04 + 0.94 * f));
      this.ride.enter(this.hud.mapCanvas);
      this.hud.setMode('ride');
      this.hud.setDrift(this.ride.drift);
      url.searchParams.delete('ride');
      url.searchParams.set('race', this.ride.trackId ?? 'port');
      window.history.replaceState(null, '', url);
      this.stage.setInsets(this.hud.insets());
      setProgress(1, 'Tayyor');
    } catch (err) {
      console.error(err);
      this.hud.toast('Trassani yuklab bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring.');
    } finally {
      loader.classList.add('is-hidden');
      this.busy = false;
    }
    // asked for with a click: the engine may start by itself (a page opened on ?ride=1 has no
    // gesture yet, and the browser would refuse the sound)
    if (this.ride?.active && this.sim?.state === 'off' && navigator.userActivation?.isActive && performance.now() - pressed < 60000) this.toggleEngine();
  }

  /** Swap the car on the turntable: model and its sound set load together. */
  async loadCar(index, first = false) {
    if (this.busy) return;
    this.busy = true;
    const loader = $('loader');
    try {
      await this._swapCar(index, first);
    } catch (err) {
      if (first) throw err;
      // The old car is still on the platform: keep it and say what happened.
      console.error(err);
      this.hud.toast('Mashinani yuklab bo‘lmadi. Internetni tekshirib, qayta urinib ko‘ring.');
    } finally {
      if (!first) loader.classList.add('is-hidden');
      this.busy = false;
    }
  }

  async _swapCar(index, first) {
    const config = CARS[index];
    const loader = $('loader');
    if (!first) {
      // Switch the current car off first: no engine may keep running behind the loading screen.
      this.throttleTarget = 0;
      this._hornHeld = false;
      this.audio.hardStop();
      if (this.sim && this.sim.state !== 'off') {
        this.sim.spec.stopTime = 0.25;
        this.sim.stop();
      }
      loader.classList.remove('is-hidden');
    }
    setProgress(first ? 0.34 : 0.1, `${config.make} ${config.name} yuklanmoqda…`);

    let modelPart = 0;
    let soundPart = 0;
    const base = first ? 0.34 : 0.1;
    const report = () => setProgress(base + (1 - base - 0.04) * (modelPart * 0.7 + soundPart * 0.3));
    const set = soundSet(config.audio);
    const [car, sounds] = await Promise.all([
      this.stage.setCar(config, (f) => {
        modelPart = f;
        report();
      }),
      set
        ? loadSoundSet(set, assetUrl(`audio/${config.audio}`), (f) => {
            soundPart = f;
            report();
          })
        : null,
    ]);

    this.index = index;
    this.config = config;
    this.car = car;
    this.sounds = sounds;
    this.audio.setSounds(sounds);
    this.throttleTarget = 0;

    // The tachometer follows the real start take: its rpm profile comes with the sound set.
    const spec = { ...config.drivetrain, wheelRadius: car.wheelRadius || config.drivetrain.wheelRadius };
    if (set) {
      spec.idleRpm = set.idleRpm;
      const runAt = set.start.runAt;
      // The tachometer follows the take up to the moment the engine answers the throttle.
      const profile = set.start.profile;
      const next = profile.findIndex(([t]) => t >= runAt);
      let atRun = set.idleRpm;
      if (next > 0) {
        const [t0, v0] = profile[next - 1];
        const [t1, v1] = profile[next];
        atRun = v0 + ((v1 - v0) * (runAt - t0)) / (t1 - t0);
      }
      spec.startProfile = [...profile.filter(([t]) => t < runAt), [runAt, atRun]];
    }
    this.sim = new Drivetrain(spec);
    this.sim.onEvent = (type, detail) => this.onSimEvent(type, detail);

    car.setPaint(config.paint.options[0].hex, true);
    this.hud.setCar({ ...config, audioCredit: set?.credit, hornCredit: set?.horn?.credit }, index, CARS.length, SHOT_ORDER);
    // The address always names the car on the platform, so a copied link opens the same one.
    const url = new URL(window.location.href);
    url.searchParams.set('car', config.id);
    window.history.replaceState(null, '', url);
    document.title = `${config.make} ${config.name} · Car Show`;
    this.hud.setTach(spec.redline);
    this.hud.setMuted(this.muted);
    this.view = 'hero';
    this.applyInsets();
    this.stage.rig.snapTo(this.stage.resolveShot(SHOTS.hero));
    this.stage.invalidate();
  }

  applyInsets() {
    const cockpit = $('cockpit');
    if (!cockpit) return;
    document.documentElement.style.setProperty('--cockpit-h', `${Math.round(cockpit.getBoundingClientRect().height + 14)}px`);
    this.hud.fit();
    this.stage.setInsets(this.hud.insets());
  }

  // --- controls -------------------------------------------------------------------------

  async toggleEngine() {
    const sim = this.sim;
    if (!sim || this.busy) return;
    if (sim.state === 'off') {
      // The car answers at once; the sound joins as soon as the browser releases audio
      // (normally a few milliseconds), at the matching point of the start take.
      if (!sim.start()) return;
      const pressed = performance.now();
      if (!(await this.unlockAudio())) return; // no sound device: the car still runs, silently
      if (this.sim === sim && (sim.state === 'starting' || sim.state === 'running')) {
        this.audio.start((performance.now() - pressed) / 1000);
        if (sim.state === 'running') this.audio.markRunning();
      }
    } else if (sim.state === 'running' || sim.state === 'starting') {
      const lead = this.audio.stop() ?? 0.3;
      sim.spec.stopTime = lead + 0.4;
      sim.stop();
    }
  }

  /** Audio may be created only inside a user gesture; every control that makes sound calls this. */
  async unlockAudio() {
    try {
      await this.audio.unlock();
      return true;
    } catch (err) {
      console.warn('[audio] not available:', err);
      return false;
    }
  }

  setThrottle(v) {
    if (this.ride?.active) this.ride.input.gas = v; // the ride works the pedal itself (reverse, gears)
    else this.throttleTarget = v;
    if (v > 0) {
      if (this.sim?.state === 'off') this.hud.toast(this.ride?.active ? 'Avval dvigatelni yoqing: Enter' : 'Avval dvigatelni yoqing: START yoki E');
      else this.audio.handover(); // ignored while the starter is still cranking
    }
  }

  async shift(dir) {
    const sim = this.sim;
    if (!sim || this.busy || this.ride?.active) return; // on the street the gearbox is automatic
    await this.unlockAudio(); // so the lever clunks even before the engine was ever started
    if (this.sim !== sim) return;
    if (dir > 0) sim.shiftUp();
    else sim.shiftDown();
  }

  /** E and Q on the street: the gearbox goes manual and takes the shift (as in the game). */
  async rideShift(dir) {
    const sim = this.sim;
    if (!sim || this.busy) return;
    await this.unlockAudio();
    if (this.sim !== sim) return;
    const was = this.ride.manual;
    this.ride.shift(dir);
    if (!was && this.ride.manual) this.hud.toast('Mexanik uzatma: E yuqoriga, Q pastga · avtomatga qaytish: AT/MT tugmasi');
  }

  async horn(on) {
    this._hornHeld = on;
    if (!on) {
      this.audio.hornUp();
      return;
    }
    if (!(await this.unlockAudio())) return;
    this.audio.hornDown();
    // Released while the browser was still opening audio: finish as a short honk, never stick on.
    if (!this._hornHeld) this.audio.hornUp();
  }

  setView(name) {
    if (!SHOTS[name]) return;
    this.view = name;
    this.hud.setView(name);
    this.stage.rig.goTo(this.stage.resolveShot(SHOTS[name]), 1.5);
  }

  setPaint(i) {
    const p = this.config.paint.options[i];
    this.car.setPaint(p.hex);
    this.hud.setPaint(i, p.name);
    this.stage.invalidate();
  }

  toggleMute() {
    this.muted = !this.muted;
    this.audio.setMuted(this.muted);
    this.hud.setMuted(this.muted);
  }

  onSimEvent(type, detail) {
    switch (type) {
      case 'start':
        this.car.kick(0.035); // the starter rocks the car on its mounts
        break;
      case 'running':
        this.audio.markRunning();
        if (this.throttleTarget > 0) this.audio.handover(); // the pedal was already down
        this.car.setLights(true);
        this.car.kick(-0.05, 0.012); // first combustion strokes
        break;
      case 'stop':
        this.car.setLights(false);
        break;
      case 'off':
        this.car.kick(0.03); // the engine shudders to rest
        break;
      case 'shift':
        this.audio.shift(detail);
        this.audio.handover();
        break;
      case 'shift-denied':
        this.hud.toast('Bu tezlikda pastroq uzatmaga o‘tib bo‘lmaydi');
        break;
      default:
        break;
    }
  }

  // --- per frame ------------------------------------------------------------------------

  frame(dt) {
    const sim = this.sim;
    if (!sim) return { active: false, wheelOmega: 0, rollTorque: 0, accel: 0 };
    const ride = this.ride?.active ? this.ride : null;
    // Fixed sub-steps: the same physics at any frame rate. The big map pauses the drive.
    let remaining = ride?.paused ? 0 : dt;
    while (remaining > 1e-6) {
      const step = Math.min(remaining, SIM_STEP);
      if (ride) ride.control(step);
      sim.throttle = approach(sim.throttle, this.throttleTarget, 16, step);
      sim.update(step);
      if (ride) ride.move(step);
      remaining -= step;
    }
    if (sim.state === 'running' || sim.state === 'starting') {
      // What the engine is doing right now, for the sound: a limiter cut and the torque cut of an
      // upshift under power are a closed throttle for a moment; a downshift is a blip of it.
      const dir = sim.shiftDir;
      const cut = sim.state !== 'running' ? false : sim.limiting ? 'limiter' : dir > 0 && sim.throttle > 0.15 ? 'shift' : false;
      const pull = dir < 0 ? Math.max(sim.load, 0.6) : sim.load;
      this.audio.update(sim.rpm, pull, sim.spec.redline, cut, sim.throttle);
    }
    this.hud.update({
      rpm: sim.rpm,
      gear: ride?.reverse ? 'R' : sim.gear,
      speedKmh: sim.speedKmh,
      redline: sim.spec.redline,
      state: sim.state,
      shifting: sim.shifting,
    });
    const state = {
      // The car reports its own motion (wheels, body, lamps); an idling engine alone changes
      // nothing in the picture, so it must not keep the GPU drawing.
      active: false,
      wheelOmega: sim.wheelOmega,
      rollTorque: sim.gear === 0 || sim.shifting ? sim.rpmRate / 9000 : sim.rpmRate / 26000,
      accel: sim.accel,
    };
    return ride ? ride.bodyState(state) : state;
  }
}

/**
 * A phone: a small touch screen held in the hand. The site is made for a computer (a keyboard
 * to drive with, a large screen, the graphics of a desktop), so a phone is asked to open it there.
 */
function isPhone() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod|Android.+Mobile|Windows Phone|Mobile Safari/i.test(ua) && !/iPad|Tablet/i.test(ua)) return true;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches && !window.matchMedia?.('(any-pointer: fine)').matches;
  return !!coarse && Math.min(screen.width, screen.height) < 600;
}

/** Ask a phone to open the site on a computer; resolves if the visitor goes on anyway. */
function askForComputer() {
  return new Promise((resolve) => {
    const box = document.createElement('div');
    box.className = 'phone-gate';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'phone-gate-title');
    box.innerHTML = `
      <div class="phone-gate__card">
        <svg class="phone-gate__icon" viewBox="0 0 48 48" aria-hidden="true"><rect x="5" y="9" width="38" height="24" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M17 39h14M24 33v6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>
        <h1 class="phone-gate__title" id="phone-gate-title">Kompyuterda oching</h1>
        <p class="phone-gate__text">Car Show kompyuter uchun yaratilgan: mashinani klaviatura bilan boshqarasiz, Samarqand ko‘chalari katta ekranda va kompyuter grafikasida to‘liq ko‘rinadi. Iltimos, bu sahifani kompyuterda oching.</p>
        <button class="phone-gate__copy" type="button" id="phone-gate-copy">Havolani nusxalash</button>
        <button class="phone-gate__go" type="button" id="phone-gate-go">Baribir telefonda ochish</button>
      </div>`;
    document.body.append(box);
    $('loader').classList.add('is-hidden');
    const copy = $('phone-gate-copy');
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(location.href);
        copy.textContent = 'Nusxalandi';
      } catch {
        copy.textContent = location.href;
      }
    });
    $('phone-gate-go').addEventListener('click', () => {
      box.remove();
      $('loader').classList.remove('is-hidden');
      resolve();
    });
  });
}

async function boot() {
  if (isPhone() && new URLSearchParams(location.search).get('phone') !== '1') await askForComputer();
  if (!supportsWebGL()) {
    $('loader-text').textContent = 'Bu brauzer 3D (WebGL) ni qo‘llamaydi. Chrome, Edge yoki Safari ning yangi versiyasida oching.';
    return;
  }
  const app = new App();
  await app.init();
  if (import.meta.env.DEV) {
    const { installDevTools } = await import('./dev.js');
    installDevTools(app);
  }
}

boot().catch((err) => {
  console.error(err);
  $('loader-text').textContent = 'Yuklashda xatolik yuz berdi. Sahifani yangilab ko‘ring.';
});
