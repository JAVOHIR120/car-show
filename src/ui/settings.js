// The graphics panel (Esc or the gear button on the track): auto or a preset, and each setting by
// hand, with a frame counter. Plain DOM.
import { ORDER } from '../game/graphics.js';

const NAMES = { auto: 'Avto', low: 'Past', medium: 'O‘rta', high: 'Yuqori', ultra: 'Ultra' };

export class SettingsPanel {
  /**
   * @param {HTMLElement} root
   * @param {import('../game/graphics.js').Graphics} graphics
   */
  constructor(root, graphics) {
    this.g = graphics;
    const el = document.createElement('div');
    el.className = 'gfx';
    el.hidden = true;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Grafika sozlamalari');
    el.innerHTML = `
      <div class="gfx__card">
        <div class="gfx__head"><h2>Grafika</h2><button class="gfx__x" type="button" aria-label="Yopish (Esc)">×</button></div>
        <p class="gfx__now" id="gfx-now"></p>
        <div class="gfx__row gfx__presets" role="radiogroup" aria-label="Sifat">
          ${['auto', ...ORDER].map((p) => `<button type="button" data-preset="${p}" role="radio">${NAMES[p]}</button>`).join('')}
        </div>
        <h3>Qo‘lda sozlash</h3>
        <label class="gfx__field"><span>Ruxsat</span><input type="range" min="50" max="100" step="5" id="gfx-scale"><b id="gfx-scale-v"></b></label>
        <div class="gfx__field"><span>Soyalar</span><div class="gfx__seg" data-key="shadows">
          <button type="button" data-v="0">O‘chiq</button><button type="button" data-v="2048">O‘rta</button><button type="button" data-v="4096">Yuqori</button></div></div>
        <div class="gfx__field"><span>Effektlar</span><div class="gfx__seg" data-key="post">
          <button type="button" data-v="off">O‘chiq</button><button type="button" data-v="bloom">Yorug‘lik</button><button type="button" data-v="full">To‘liq (AO)</button></div></div>
        <div class="gfx__field"><span>G‘ildirak xiraligi</span><div class="gfx__seg" data-key="blur">
          <button type="button" data-v="1">O‘chiq</button><button type="button" data-v="4">O‘rta</button><button type="button" data-v="8">Yuqori</button></div></div>
        <label class="gfx__field gfx__check"><span>Kadrlar soni (FPS)</span><input type="checkbox" id="gfx-fps"></label>
        <p class="gfx__hint">Avto: videokartaga qarab bir marta tanlaydi; poyga davomida grafika o‘zgarmaydi.</p>
        <p class="gfx__hint gfx__gpu" id="gfx-gpu"></p>
      </div>`;
    root.append(el);
    const fps = document.createElement('div');
    fps.className = 'gfx-fps';
    fps.hidden = true;
    root.append(fps);
    this.el = el;
    this.fpsEl = fps;
    const $ = (s) => el.querySelector(s);
    this.now = $('#gfx-now');
    this.scale = $('#gfx-scale');
    this.scaleV = $('#gfx-scale-v');
    this.fps = $('#gfx-fps');
    // the card the game draws on, as the browser names it ("ANGLE (NVIDIA, NVIDIA GeForce RTX
    // 3050 Laptop GPU (0x…) Direct3D11 …)" → the card's own name)
    const gpu = String(this.g.stage.gpu ?? '');
    const name = (gpu.match(/ANGLE \([^,]+,\s*([^,(]+)/)?.[1] ?? gpu).trim();
    $('#gfx-gpu').textContent = name ? `Videokarta: ${name}${this.g.stage.gpuWeak ? ' (ichki, kuchsiz)' : ''}` : '';
    el.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => this.g.choose(b.dataset.preset)));
    el.querySelectorAll('.gfx__seg').forEach((seg) =>
      seg.querySelectorAll('button').forEach((b) =>
        b.addEventListener('click', () => {
          const key = seg.dataset.key;
          const raw = b.dataset.v;
          this.g.set(key, key === 'post' ? raw : Number(raw));
        }),
      ),
    );
    this.scale.addEventListener('input', () => this.g.set('scale', Number(this.scale.value) / 100));
    this.fps.addEventListener('change', () => this.g.setFps(this.fps.checked));
    $('.gfx__x').addEventListener('click', () => this.close());
    el.addEventListener('pointerdown', (e) => e.target === el && this.close());
    this.g.onChange = () => this.render();
    this.render();
  }

  get open() {
    return !this.el.hidden;
  }

  toggle() {
    if (this.open) this.close();
    else {
      this.el.hidden = false;
      this.render();
    }
  }

  close() {
    this.el.hidden = true;
  }

  /** Show the state; cheap enough to call on every change. */
  render() {
    const g = this.g;
    const v = g.values;
    const active = g.mode === 'auto' ? 'auto' : g.mode === 'preset' ? g.preset : null;
    this.el.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.preset === active)));
    this.el.querySelectorAll('.gfx__seg').forEach((seg) =>
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('is-on', String(v[seg.dataset.key]) === b.dataset.v)),
    );
    const pct = Math.round(v.scale * 100);
    if (Number(this.scale.value) !== pct) this.scale.value = String(pct);
    this.scaleV.textContent = `${pct}%`;
    this.fps.checked = g.showFps;
    const fps = g.fps ? ` · ${Math.round(g.fps)} kadr/s` : '';
    this.now.textContent = g.mode === 'auto' ? `Avto tanladi: ${NAMES[g.preset]}${fps}` : g.mode === 'custom' ? `Qo‘lda sozlangan${fps}` : `${NAMES[g.preset]}${fps}`;
    this.fpsEl.hidden = !g.showFps;
    if (g.showFps) this.fpsEl.textContent = `${Math.round(g.fps)} FPS`;
  }
}
