# DT Mascot — Integration Guide for Detour

Standalone, zero-dependency mascot animation component for **DT** using the exact supplied transparent PNG assets (`dt-default.png`, `dt-thinking.png`, `dt-alert.png`, `dt-happy.png`).

## Files in This Package

- `dt-mascot.css` — Lightweight CSS animations, smooth pose crossfades, 32px–160px scaling, and `prefers-reduced-motion` support.
- `dt-mascot.mjs` — Native ES module exporting `createDTMascot`, `DTMascotElement`, `defineDTMascotElement`, `DT_STATES`, and `DT_ASSET_FILES`.
- `assets/` — Exact supplied transparent PNG assets (plus optional `dt-loading.gif`).
- `index.html` — Standalone interactive preview for testing states, sizes, backgrounds, and reduced motion.

## Preview Locally

Serve `dt-mascot/` over any local static HTTP server (browsers restrict ES module imports over `file://`):

```bash
npx serve dt-mascot
# or
python -m http.server 4173 --directory dt-mascot
```

Then open `http://localhost:4173` (or the printed URL).

## Integrating Into Detour (Codex Handoff)

### 1. Copy the reusable files into `public/`

Copy these files into the Detour web app:

- `dt-mascot/dt-mascot.css` → `public/dt-mascot.css`
- `dt-mascot/dt-mascot.mjs` → `public/dt-mascot.mjs`
- `dt-mascot/assets/dt-*.png` → `public/assets/dt/` (or any static folder passed via `assetBase`)

### 2. Include the stylesheet in `public/index.html`

```html
<link rel="stylesheet" href="./dt-mascot.css" />
```

### 3. Mount and control DT from JavaScript (`public/app.mjs` or `public/chat.mjs`)

#### Option A: Imperative API (recommended for `app.mjs` / `chat.mjs`)

```js
import { createDTMascot } from './dt-mascot.mjs';

const mascot = createDTMascot(document.getElementById('dt-slot'), {
  state: 'idle',
  size: 48, // clamped to 32..160
  assetBase: './assets/dt',
  happyDuration: 1650, // ms before `happy` auto-returns to `idle`
  onStateChange: ({ state, previousState, reason }) => {
    // `reason` is 'external' or 'auto' (when happy returns to idle)
    console.debug('DT:', previousState, '->', state, reason);
  },
});

// Drive state externally from Detour's real agent/UI state:
mascot.setState('thinking'); // loops until next state
mascot.setState('alert');    // plays one quick upward bounce (re-triggers on repeated calls)
mascot.setState('happy');    // celebratory jump + stars, then auto-returns to 'idle'
mascot.setState('idle');     // gentle breathing + subtle occasional bounce

// Resize dynamically (clamped to 32px–160px):
mascot.setSize(64);

// Clean up if unmounting:
mascot.destroy();
```

#### Option B: Custom Element (`<dt-mascot>`)

```js
import { defineDTMascotElement } from './dt-mascot.mjs';
defineDTMascotElement();
```

```html
<dt-mascot id="dt" state="idle" size="56" asset-base="./assets/dt"></dt-mascot>
```

```js
const el = document.getElementById('dt');
el.state = 'thinking'; // or el.setAttribute('state', 'thinking')
el.addEventListener('dt-state-change', (e) => {
  console.debug(e.detail); // { state, previousState, reason }
});
```

## Suggested Detour State Mapping

| Detour App Event | DT State | Behaviour |
| --- | --- | --- |
| Default / resting companion | `idle` | Gentle breathing + subtle occasional bounce |
| Agent processing / replanning / tool calls | `thinking` | Gentle side-to-side rocking + 3 animated dots (seamless loop) |
| Risk detected / schedule conflict / new alert | `alert` | One quick upward bounce + animated exclamation mark (attentive, no shaking) |
| Plan applied / proposal accepted / task succeeded | `happy` | Celebratory jump with squash & stretch + colourful stars, auto-returns to `idle` |

## Technical Notes

- **Transparent backgrounds**: `.dt-mascot` and all inner layers use `background: transparent` so DT sits cleanly on any light, warm, or dark surface.
- **No flash on state switch**: All four PNG poses are mounted and stacked inside `.dt-mascot__body` with a 200ms opacity/scale crossfade.
- **Responsive sizing (32px–160px)**: `--dt-size` is clamped to `32px–160px` in both CSS and JS, and accent elements (thinking dots, exclamation mark, stars) scale proportionally with minimum pixel floors for 32px legibility.
- **Accessibility & `prefers-reduced-motion`**:
  - Disables continuous motion, bounce, rocking, jump, and star bursts when `prefers-reduced-motion: reduce` is active (or `reducedMotion: true` is set).
  - Keeps clear static pose crossfades and static status accents, while still honouring the `happy` → `idle` return timer.
  - Exposes `role="img"` and updates `aria-label` per state (or pass `decorative: true` when paired with visible status text).
- **Zero dependencies**: Pure HTML, CSS, and ES module JavaScript — no external animation libraries or runtime AI calls.
