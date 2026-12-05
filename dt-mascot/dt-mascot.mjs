/**
 * DT Mascot Component — Detour
 *
 * Lightweight, zero-dependency animated mascot controller using the supplied
 * transparent PNG assets. Supports both imperative JS (`createDTMascot`) and
 * declarative Custom Element (`<dt-mascot>`) usage.
 */

export const DT_STATES = Object.freeze(['idle', 'thinking', 'alert', 'happy']);

export const DT_ASSET_FILES = Object.freeze({
  idle: 'dt-default.png',
  thinking: 'dt-thinking.png',
  alert: 'dt-alert.png',
  happy: 'dt-happy.png',
});

export const DT_MIN_SIZE = 32;
export const DT_MAX_SIZE = 160;
export const DT_DEFAULT_SIZE = 96;
export const DT_DEFAULT_HAPPY_DURATION = 1650;

const STATE_LABELS = Object.freeze({
  idle: 'DT mascot, idle',
  thinking: 'DT mascot, thinking',
  alert: 'DT mascot, alert',
  happy: 'DT mascot, celebrating',
});

const STAR_SVG_PATH =
  'M12 1.8c.7 4.4 2.4 6.1 6.8 6.8-4.4.7-6.1 2.4-6.8 6.8-.7-4.4-2.4-6.1-6.8-6.8 4.4-.7 6.1-2.4 6.8-6.8Z';

function normalizeState(value) {
  const normalized = String(value || 'idle').trim().toLowerCase();
  return DT_STATES.includes(normalized) ? normalized : 'idle';
}

function clampSize(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DT_DEFAULT_SIZE;
  return Math.min(DT_MAX_SIZE, Math.max(DT_MIN_SIZE, Math.round(numeric)));
}

function resolveAssetUrl(assetBase, filename) {
  const base = String(assetBase || './assets').replace(/\/+$/, '');
  return `${base}/${filename}`;
}

function createMascotMarkup(assetBase, assets) {
  const files = { ...DT_ASSET_FILES, ...(assets || {}) };
  const posesHtml = DT_STATES.map((pose) => {
    const src = resolveAssetUrl(assetBase, files[pose]);
    return `<img class="dt-mascot__pose" data-pose="${pose}" src="${src}" alt="" draggable="false" decoding="async" />`;
  }).join('');

  const starsHtml = [1, 2, 3, 4, 5, 6]
    .map(
      (index) =>
        `<svg class="dt-mascot__star dt-mascot__star--${index}" viewBox="0 0 24 24" focusable="false"><path fill="currentColor" d="${STAR_SVG_PATH}" /></svg>`
    )
    .join('');

  return `
    <div class="dt-mascot__stage">
      <div class="dt-mascot__body">
        ${posesHtml}
      </div>
      <div class="dt-mascot__thinking-dots" aria-hidden="true">
        <span class="dt-mascot__dot"></span>
        <span class="dt-mascot__dot"></span>
        <span class="dt-mascot__dot"></span>
      </div>
      <div class="dt-mascot__alert-mark" aria-hidden="true">
        <svg viewBox="0 0 24 32" focusable="false">
          <path d="M12 3.5c2 0 3.4 1.5 3.1 3.5l-1.3 10.6c-.15 1.15-.85 1.9-1.8 1.9s-1.65-.75-1.8-1.9L8.9 7c-.3-2 1.1-3.5 3.1-3.5Z" />
          <circle cx="12" cy="25.8" r="2.75" />
        </svg>
      </div>
      <div class="dt-mascot__stars" aria-hidden="true">
        ${starsHtml}
      </div>
    </div>
  `.trim();
}

/**
 * Create a reusable DT mascot controller mounted inside `container`.
 *
 * @param {HTMLElement} container - Target parent element (or omit to append `controller.element` yourself).
 * @param {object} [options]
 * @param {'idle'|'thinking'|'alert'|'happy'} [options.state='idle']
 * @param {number} [options.size=96] - Size in px (clamped to 32..160)
 * @param {string} [options.assetBase='./assets'] - Directory containing dt-*.png
 * @param {Partial<Record<'idle'|'thinking'|'alert'|'happy', string>>} [options.assets] - Optional filename overrides
 * @param {number} [options.happyDuration=1650] - Milliseconds before `happy` returns to `idle` (0 disables auto-return)
 * @param {boolean|null} [options.reducedMotion=null] - `true` or `false` to override OS prefers-reduced-motion; `null` follows OS
 * @param {boolean} [options.decorative=false] - If true, hides mascot from screen readers
 * @param {(detail: { state: string, previousState: string, reason: string }) => void} [options.onStateChange]
 */
export function createDTMascot(container, options = {}) {
  const config = {
    state: normalizeState(options.state),
    size: clampSize(options.size ?? DT_DEFAULT_SIZE),
    assetBase: options.assetBase ?? './assets',
    assets: options.assets ?? null,
    happyDuration:
      typeof options.happyDuration === 'number' && options.happyDuration >= 0
        ? options.happyDuration
        : DT_DEFAULT_HAPPY_DURATION,
    reducedMotion:
      typeof options.reducedMotion === 'boolean' ? options.reducedMotion : null,
    decorative: Boolean(options.decorative),
    onStateChange: typeof options.onStateChange === 'function' ? options.onStateChange : null,
  };

  const root = document.createElement('div');
  root.className = 'dt-mascot';
  root.style.setProperty('--dt-size', `${config.size}px`);
  root.innerHTML = createMascotMarkup(config.assetBase, config.assets);

  if (config.decorative) {
    root.setAttribute('aria-hidden', 'true');
  } else {
    root.setAttribute('role', 'img');
    root.setAttribute('aria-label', STATE_LABELS[config.state]);
  }

  let currentState = config.state;
  let happyTimer = null;
  let destroyed = false;

  function clearHappyTimer() {
    if (happyTimer !== null) {
      clearTimeout(happyTimer);
      happyTimer = null;
    }
  }

  function applyReducedMotion(value) {
    if (value === true) {
      root.setAttribute('data-reduced-motion', 'true');
    } else if (value === false) {
      root.setAttribute('data-reduced-motion', 'false');
    } else {
      root.removeAttribute('data-reduced-motion');
    }
  }

  function restartOneShotAnimation() {
    root.classList.add('dt-mascot--retrigger');
    // Force reflow so one-shot CSS keyframes replay cleanly from 0%.
    void root.offsetWidth;
    root.classList.remove('dt-mascot--retrigger');
  }

  function scheduleHappyReturn() {
    clearHappyTimer();
    if (config.happyDuration <= 0) return;
    happyTimer = setTimeout(() => {
      happyTimer = null;
      if (!destroyed && currentState === 'happy') {
        setState('idle', { reason: 'auto' });
      }
    }, config.happyDuration);
  }

  function setState(nextState, { retrigger = true, reason = 'external' } = {}) {
    if (destroyed) return currentState;

    const target = normalizeState(nextState);
    const previousState = currentState;
    const isOneShot = target === 'alert' || target === 'happy';

    clearHappyTimer();
    currentState = target;
    root.dataset.state = target;

    if (!config.decorative) {
      root.setAttribute('aria-label', STATE_LABELS[target]);
    }

    if (isOneShot && retrigger) {
      restartOneShotAnimation();
    }

    if (target === 'happy') {
      scheduleHappyReturn();
    }

    if (previousState !== target || retrigger) {
      const detail = { state: target, previousState, reason };
      root.dispatchEvent(new CustomEvent('dt-state-change', { detail, bubbles: true }));
      if (config.onStateChange) {
        config.onStateChange(detail);
      }
    }

    return currentState;
  }

  function setSize(px) {
    if (destroyed) return config.size;
    config.size = clampSize(px);
    root.style.setProperty('--dt-size', `${config.size}px`);
    return config.size;
  }

  function setReducedMotion(value) {
    if (destroyed) return;
    config.reducedMotion = typeof value === 'boolean' ? value : null;
    applyReducedMotion(config.reducedMotion);
  }

  function setAssetBase(nextAssetBase) {
    if (destroyed) return;
    config.assetBase = nextAssetBase ?? './assets';
    const files = { ...DT_ASSET_FILES, ...(config.assets || {}) };
    for (const img of root.querySelectorAll('.dt-mascot__pose')) {
      const pose = img.getAttribute('data-pose');
      if (pose && files[pose]) {
        img.src = resolveAssetUrl(config.assetBase, files[pose]);
      }
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearHappyTimer();
    root.remove();
  }

  applyReducedMotion(config.reducedMotion);
  root.dataset.state = currentState;

  if (currentState === 'happy') {
    scheduleHappyReturn();
  }

  if (container instanceof HTMLElement) {
    container.appendChild(root);
  }

  return {
    element: root,
    getState: () => currentState,
    getSize: () => config.size,
    setState,
    setSize,
    setReducedMotion,
    setAssetBase,
    destroy,
  };
}

const BaseHTMLElement = typeof HTMLElement !== 'undefined' ? HTMLElement : class {};

/**
 * Optional Custom Element: <dt-mascot state="idle" size="96" asset-base="./assets"></dt-mascot>
 * Automatically reflects `state` when `happy` finishes and returns to `idle`.
 */
export class DTMascotElement extends BaseHTMLElement {
  static get observedAttributes() {
    return ['state', 'size', 'asset-base', 'happy-duration', 'reduced-motion', 'decorative'];
  }

  constructor() {
    super();
    this._controller = null;
    this._syncingAttribute = false;
  }

  connectedCallback() {
    if (this._controller) return;
    this.style.display = 'inline-flex';
    this.style.background = 'transparent';

    const happyAttr = this.getAttribute('happy-duration');
    const reducedAttr = this.getAttribute('reduced-motion');

    this._controller = createDTMascot(this, {
      state: this.getAttribute('state') || 'idle',
      size: this.hasAttribute('size') ? Number(this.getAttribute('size')) : DT_DEFAULT_SIZE,
      assetBase: this.getAttribute('asset-base') || './assets',
      happyDuration: happyAttr !== null ? Number(happyAttr) : DT_DEFAULT_HAPPY_DURATION,
      reducedMotion:
        reducedAttr === 'true' ? true : reducedAttr === 'false' ? false : null,
      decorative: this.hasAttribute('decorative'),
      onStateChange: ({ state, reason }) => {
        if (reason === 'auto' && this.getAttribute('state') !== state) {
          this._syncingAttribute = true;
          this.setAttribute('state', state);
          this._syncingAttribute = false;
        }
      },
    });
  }

  disconnectedCallback() {
    if (this._controller) {
      this._controller.destroy();
      this._controller = null;
    }
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (!this._controller || this._syncingAttribute) return;
    if (name === 'state' && oldValue !== newValue) {
      this._controller.setState(newValue || 'idle');
    } else if (name === 'size') {
      this._controller.setSize(newValue === null ? DT_DEFAULT_SIZE : Number(newValue));
    } else if (name === 'asset-base') {
      this._controller.setAssetBase(newValue || './assets');
    } else if (name === 'reduced-motion') {
      this._controller.setReducedMotion(
        newValue === 'true' ? true : newValue === 'false' ? false : null
      );
    }
  }

  get state() {
    return this._controller ? this._controller.getState() : normalizeState(this.getAttribute('state'));
  }

  set state(value) {
    const next = normalizeState(value);
    if (this._controller) {
      this._controller.setState(next, { retrigger: true });
    }
    this._syncingAttribute = true;
    this.setAttribute('state', next);
    this._syncingAttribute = false;
  }

  get size() {
    return this._controller ? this._controller.getSize() : clampSize(this.getAttribute('size'));
  }

  set size(value) {
    const next = clampSize(value);
    this.setAttribute('size', String(next));
  }
}

export function defineDTMascotElement(tagName = 'dt-mascot') {
  if (typeof customElements !== 'undefined' && !customElements.get(tagName)) {
    customElements.define(tagName, DTMascotElement);
  }
}
