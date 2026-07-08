# Background Removal Refinement — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users refine an AI background-removal result in the browser via edge grow/shrink, feather, and a manual erase/restore brush with undo/redo.

**Architecture:** All new logic is client-side JS operating on canvas pixel data (`static/imageOps.js` for pure alpha-channel filters, `static/app.js` for DOM wiring). The backend (`app.py`, `/api/remove-background`) is untouched. Spec: `docs/superpowers/specs/2026-07-06-background-refinement-design.md`.

**Tech Stack:** Vanilla JS, HTML5 Canvas 2D, Pointer Events. No build step, no framework, no new runtime dependency.

## Global Constraints

- No changes to `app.py` or the `/api/remove-background` API contract (spec: Scope).
- No project-level test framework is introduced (spec: Testing). Verification uses a **gitignored** `.verify/` Playwright harness at the project root — this is implementation-time tooling, not a shipped test suite, and is already set up (see "Verification harness" below).
- Edge slider range: -20..20, default 0. Feather slider range: 0..20, default 0 (spec: UI).
- Brush: hard-edge, size-only (5..150px), two modes (Erase/Restore), no hardness/opacity (spec: UI).
- Sliders always recompute from the immutable `baseAlpha`; touching a slider after brush strokes exist discards them after a confirm prompt (spec: Architecture, Edit order decision).
- Undo/redo is per-stroke (not per-pixel), stack capped at 20 (spec: Undo/redo).
- This project is not currently a git repo. **Do not run `git init` or any git commands as part of this plan** — the user will handle git setup separately when needed. Skip all "commit" steps; just leave files saved.

## Verification harness (already set up, do not recreate)

`/Users/agungrdhan/Projects/bg-remover/.verify/` contains:
- `package.json` + `node_modules/playwright` (installed via `npm install playwright@1.61.1`)
- `helpers.js` — exports `PROJECT_DIR`, `BASE_URL` (`http://127.0.0.1:8765`), `PORT` (8765), `startServer()` (spawns `venv/bin/python3 -m uvicorn app:app` with `MODEL_NAME=u2netp`, resolves once "Application startup complete" appears on stdout/stderr), `uploadAndWaitForResult(page)` (navigates to the app, uploads `test_input.png` via `#fileInput`, waits for `#status` to contain "Done").
- `.verify/` is in `.gitignore`.

Every task below that needs browser verification writes a small script into `.verify/` that `require('./helpers')` and runs via `node .verify/verify-taskN.js`, then deletes nothing — leave the scripts in place for re-running later.

---

### Task 1: Extract inline script into `static/app.js`

Pure refactor, no behavior change. This gives a clean base to add the refine feature into, and an early regression checkpoint.

**Files:**
- Create: `static/app.js`
- Modify: `static/index.html:122-197` (remove inline `<script>` body, add `<script src="/static/app.js"></script>`)
- Test: `.verify/verify-task1.js`

**Interfaces:**
- Produces: no new symbols; behavior must be pixel-identical to current `index.html`.

- [ ] **Step 1: Create `static/app.js` with the current inline script's exact contents**

```javascript
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const previews = document.getElementById('previews');
const originalImg = document.getElementById('originalImg');
const resultBox = document.getElementById('resultBox');
const actions = document.getElementById('actions');
const downloadBtn = document.getElementById('downloadBtn');
const resetBtn = document.getElementById('resetBtn');
const statusEl = document.getElementById('status');

let resultUrl = null;

dropzone.addEventListener('click', () => fileInput.click());
dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('drag'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag'));
dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('drag');
  if (e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);
});
fileInput.addEventListener('change', (e) => {
  if (e.target.files.length) handleFile(e.target.files[0]);
});
resetBtn.addEventListener('click', () => {
  previews.style.display = 'none';
  actions.style.display = 'none';
  statusEl.textContent = '';
  fileInput.value = '';
  resultBox.innerHTML = '<span style="color: var(--muted); font-size: 13px;">Processing…</span>';
  downloadBtn.disabled = true;
});

async function handleFile(file) {
  if (!file.type.startsWith('image/')) {
    statusEl.textContent = 'Please choose an image file.';
    return;
  }
  originalImg.src = URL.createObjectURL(file);
  previews.style.display = 'grid';
  actions.style.display = 'flex';
  downloadBtn.disabled = true;
  resultBox.innerHTML = '<span style="color: var(--muted); font-size: 13px;">Processing…</span>';
  statusEl.textContent = 'Removing background locally…';

  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await fetch('/api/remove-background', { method: 'POST', body: formData });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Request failed (${res.status})`);
    }
    const blob = await res.blob();
    resultUrl = URL.createObjectURL(blob);
    resultBox.innerHTML = '';
    const img = document.createElement('img');
    img.src = resultUrl;
    resultBox.appendChild(img);
    downloadBtn.disabled = false;
    statusEl.textContent = 'Done.';
  } catch (e) {
    resultBox.innerHTML = '<span style="color: #ff8080; font-size: 13px;">Failed</span>';
    statusEl.textContent = e.message || 'Something went wrong.';
  }
}

downloadBtn.addEventListener('click', () => {
  if (!resultUrl) return;
  const a = document.createElement('a');
  a.href = resultUrl;
  a.download = 'background-removed.png';
  a.click();
});
```

- [ ] **Step 2: Modify `static/index.html`** — replace the entire `<script>...</script>` block (lines 122-197) with:

```html
<script src="/static/app.js"></script>
```

- [ ] **Step 3: Write `.verify/verify-task1.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await uploadAndWaitForResult(page);

    const hasImg = await page.$('#resultBox img');
    if (!hasImg) throw new Error('expected an <img> in #resultBox after processing');

    const downloadDisabled = await page.$eval('#downloadBtn', (b) => b.disabled);
    if (downloadDisabled) throw new Error('expected downloadBtn to be enabled');

    console.log('PASS: task1 regression (extraction did not change behavior)');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 4: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task1.js`
Expected: `PASS: task1 regression (extraction did not change behavior)`

---

### Task 2: `static/imageOps.js` — pure alpha-channel filters

**Files:**
- Create: `static/imageOps.js`
- Test: `.verify/verify-task2.js` (plain Node, no browser — these are pure functions)

**Interfaces:**
- Produces: `ImageOps.erodeDilate(alpha, width, height, radius)` → `Uint8ClampedArray`; `ImageOps.featherAlpha(alpha, width, height, radius)` → `Uint8ClampedArray`. Both accept and return a single-channel `Uint8ClampedArray` of length `width*height`. Exposed as `window.ImageOps` in the browser and `module.exports` in Node (UMD-style), so the same file is testable from plain Node without a browser.

- [ ] **Step 1: Write the failing test — `.verify/verify-task2.js`**

```javascript
const assert = require('assert');
const { erodeDilate, featherAlpha } = require('../static/imageOps.js');

const w = 3, h = 3;
// single opaque pixel dead center, everything else transparent
const alpha = Uint8ClampedArray.from([0, 0, 0, 0, 255, 0, 0, 0, 0]);

// radius 0 is a no-op passthrough for both filters
assert.deepStrictEqual(Array.from(erodeDilate(alpha, w, h, 0)), Array.from(alpha));
assert.deepStrictEqual(Array.from(featherAlpha(alpha, w, h, 0)), Array.from(alpha));

// erode (negative radius) shrinks: an isolated 1px opaque dot surrounded by
// transparent neighbors within the window must go to 0
const eroded = erodeDilate(alpha, w, h, -1);
assert.strictEqual(eroded[4], 0, 'erode should shrink an isolated opaque pixel to 0');

// dilate (positive radius) grows: with radius 1 every pixel in this 3x3 grid
// is within the square window of the center, so all should become 255
const dilated = erodeDilate(alpha, w, h, 1);
for (let i = 0; i < 9; i++) {
  assert.strictEqual(dilated[i], 255, `dilate should set pixel ${i} to 255`);
}

// feather softens: center should drop below 255, a neighbor should rise above 0
const feathered = featherAlpha(alpha, w, h, 1);
assert.ok(feathered[4] < 255, 'feather should soften the center below 255');
assert.ok(feathered[1] > 0, 'feather should raise a neighbor above 0');

console.log('PASS: task2 imageOps.js pure function tests');
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task2.js`
Expected: `Error: Cannot find module '../static/imageOps.js'`

- [ ] **Step 3: Create `static/imageOps.js`**

```javascript
(function (global) {
  function boxExtreme1D(src, width, height, radius, horizontal, useMax) {
    const dst = new Uint8ClampedArray(src.length);
    if (horizontal) {
      for (let y = 0; y < height; y++) {
        const rowOffset = y * width;
        for (let x = 0; x < width; x++) {
          let extreme = useMax ? 0 : 255;
          const xMin = Math.max(0, x - radius);
          const xMax = Math.min(width - 1, x + radius);
          for (let xx = xMin; xx <= xMax; xx++) {
            const v = src[rowOffset + xx];
            if (useMax ? v > extreme : v < extreme) extreme = v;
          }
          dst[rowOffset + x] = extreme;
        }
      }
    } else {
      for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
          let extreme = useMax ? 0 : 255;
          const yMin = Math.max(0, y - radius);
          const yMax = Math.min(height - 1, y + radius);
          for (let yy = yMin; yy <= yMax; yy++) {
            const v = src[yy * width + x];
            if (useMax ? v > extreme : v < extreme) extreme = v;
          }
          dst[y * width + x] = extreme;
        }
      }
    }
    return dst;
  }

  function erodeDilate(alpha, width, height, radius) {
    if (!radius) return Uint8ClampedArray.from(alpha);
    const useMax = radius > 0;
    const r = Math.abs(radius);
    const pass1 = boxExtreme1D(alpha, width, height, r, true, useMax);
    return boxExtreme1D(pass1, width, height, r, false, useMax);
  }

  function boxBlur1D(src, width, height, radius, horizontal) {
    const dst = new Uint8ClampedArray(src.length);
    if (horizontal) {
      for (let y = 0; y < height; y++) {
        const rowOffset = y * width;
        for (let x = 0; x < width; x++) {
          let sum = 0, count = 0;
          const xMin = Math.max(0, x - radius);
          const xMax = Math.min(width - 1, x + radius);
          for (let xx = xMin; xx <= xMax; xx++) { sum += src[rowOffset + xx]; count++; }
          dst[rowOffset + x] = Math.round(sum / count);
        }
      }
    } else {
      for (let x = 0; x < width; x++) {
        for (let y = 0; y < height; y++) {
          let sum = 0, count = 0;
          const yMin = Math.max(0, y - radius);
          const yMax = Math.min(height - 1, y + radius);
          for (let yy = yMin; yy <= yMax; yy++) { sum += src[yy * width + x]; count++; }
          dst[y * width + x] = Math.round(sum / count);
        }
      }
    }
    return dst;
  }

  function featherAlpha(alpha, width, height, radius) {
    if (!radius) return Uint8ClampedArray.from(alpha);
    let result = alpha;
    for (let pass = 0; pass < 3; pass++) {
      result = boxBlur1D(result, width, height, radius, true);
      result = boxBlur1D(result, width, height, radius, false);
    }
    return result;
  }

  const ImageOps = { erodeDilate, featherAlpha };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ImageOps;
  } else {
    global.ImageOps = ImageOps;
  }
})(typeof window !== 'undefined' ? window : globalThis);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task2.js`
Expected: `PASS: task2 imageOps.js pure function tests`

---

### Task 3: Canvas result + refine panel markup + edge/feather pipeline

Replaces the static `<img>` result with a `<canvas>`, adds the full refine panel markup (all controls, even ones not wired until later tasks), and wires the Edge/Feather sliders end to end.

**Files:**
- Modify: `static/index.html` (add refine panel HTML + CSS, add `<script src="/static/imageOps.js">` before `app.js`)
- Modify: `static/app.js` (new element refs, pixel-state vars, canvas-based render pipeline)
- Test: `.verify/verify-task3.js`

**Interfaces:**
- Consumes: `ImageOps.erodeDilate`, `ImageOps.featherAlpha` (Task 2).
- Produces: `renderResult()` (recomputes `resultCanvas` from `baseAlpha` using current slider values), `scheduleRenderResult()` (debounced wrapper, later upgraded in Task 6), `initResultFromBlob(blob)` → `Promise<void>`, `loadOriginalImage(file)` → `Promise<HTMLImageElement>`, module-level `resultCanvas`, `resultCtx`, `originalCanvas`, `originalCtx`, `imgWidth`, `imgHeight`, `baseAlpha`.

- [ ] **Step 1: Modify `static/index.html`** — add this CSS inside the existing `<style>` block, right before the closing `</style>`:

```css
.refine { margin-top: 20px; padding-top: 20px; border-top: 1px solid var(--border); }
.refine-row { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.refine-row label, .refine-label-static { width: 140px; font-size: 13px; color: var(--muted); flex-shrink: 0; }
.refine-row input[type="range"] { flex: 1; }
.refine-value { width: 30px; text-align: right; font-size: 13px; color: var(--text); }
.brush-toggle { background: transparent; border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 6px 14px; font-size: 13px; cursor: pointer; }
.brush-toggle.active { background: var(--accent); border-color: var(--accent); color: white; }
.history-row { justify-content: flex-start; }
#resultBox canvas { max-width: 100%; max-height: 320px; display: block; touch-action: none; cursor: none; }
#brushCursor {
  position: fixed;
  border: 2px solid var(--accent);
  border-radius: 50%;
  pointer-events: none;
  display: none;
  z-index: 10;
}
```

- [ ] **Step 2: Modify `static/index.html`** — insert this markup right after the `</div>` that closes `<div class="previews" ...>` and before `<div class="actions" ...>`:

```html
<div class="refine" id="refinePanel" style="display:none;">
  <div class="refine-row">
    <label for="edgeSlider">Edge (shrink &harr; grow)</label>
    <input type="range" id="edgeSlider" min="-20" max="20" value="0" step="1" />
    <span class="refine-value" id="edgeValue">0</span>
  </div>
  <div class="refine-row">
    <label for="featherSlider">Feather</label>
    <input type="range" id="featherSlider" min="0" max="20" value="0" step="1" />
    <span class="refine-value" id="featherValue">0</span>
  </div>

  <div class="refine-row brush-row">
    <span class="refine-label-static">Brush</span>
    <button class="brush-toggle active" id="eraseBtn" type="button">Erase</button>
    <button class="brush-toggle" id="restoreBtn" type="button">Restore</button>
  </div>
  <div class="refine-row">
    <label for="brushSizeSlider">Size</label>
    <input type="range" id="brushSizeSlider" min="5" max="150" value="30" step="1" />
    <span class="refine-value" id="brushSizeValue">30</span>
  </div>

  <div class="refine-row history-row">
    <button class="secondary" id="undoBtn" type="button" disabled>Undo</button>
    <button class="secondary" id="redoBtn" type="button" disabled>Redo</button>
    <button class="secondary" id="resetAllBtn" type="button">Reset all</button>
  </div>
</div>
```

- [ ] **Step 3: Modify `static/index.html`** — add the brush cursor element right after `<div class="card">`'s opening tag (as a sibling of `.card`, so it can float via `position: fixed`), and add the `imageOps.js` script tag before `app.js`:

```html
<div id="brushCursor"></div>
```

```html
<script src="/static/imageOps.js"></script>
<script src="/static/app.js"></script>
```

- [ ] **Step 4: Modify `static/app.js`** — after the line `const statusEl = document.getElementById('status');`, replace `let resultUrl = null;` with:

```javascript
// --- refine panel elements ---
const refinePanel = document.getElementById('refinePanel');
const edgeSlider = document.getElementById('edgeSlider');
const edgeValue = document.getElementById('edgeValue');
const featherSlider = document.getElementById('featherSlider');
const featherValue = document.getElementById('featherValue');
const eraseBtn = document.getElementById('eraseBtn');
const restoreBtn = document.getElementById('restoreBtn');
const brushSizeSlider = document.getElementById('brushSizeSlider');
const brushSizeValue = document.getElementById('brushSizeValue');
const undoBtn = document.getElementById('undoBtn');
const redoBtn = document.getElementById('redoBtn');
const resetAllBtn = document.getElementById('resetAllBtn');
const brushCursor = document.getElementById('brushCursor');

// --- pixel state ---
const originalCanvas = document.createElement('canvas');
const originalCtx = originalCanvas.getContext('2d');
let resultCanvas = null;
let resultCtx = null;
let imgWidth = 0;
let imgHeight = 0;
let baseAlpha = null; // Uint8ClampedArray length imgWidth*imgHeight, immutable AI mask
let brushMode = 'erase'; // 'erase' | 'restore'
let brushSize = Number(brushSizeSlider.value);
let isPainting = false;
let lastPaintPoint = null;
let undoStack = [];
let redoStack = [];
const UNDO_LIMIT = 20;
let sliderDebounceTimer = null;
```

- [ ] **Step 5: Modify `static/app.js`** — replace the whole `handleFile` function with:

```javascript
async function handleFile(file) {
  if (!file.type.startsWith('image/')) {
    statusEl.textContent = 'Please choose an image file.';
    return;
  }
  originalImg.src = URL.createObjectURL(file);
  await loadOriginalImage(file);
  previews.style.display = 'grid';
  actions.style.display = 'flex';
  downloadBtn.disabled = true;
  resultBox.innerHTML = '<span style="color: var(--muted); font-size: 13px;">Processing…</span>';
  statusEl.textContent = 'Removing background locally…';

  const formData = new FormData();
  formData.append('file', file);

  try {
    const res = await fetch('/api/remove-background', { method: 'POST', body: formData });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || `Request failed (${res.status})`);
    }
    const blob = await res.blob();
    await initResultFromBlob(blob);
    downloadBtn.disabled = false;
    statusEl.textContent = 'Done.';
  } catch (e) {
    resultBox.innerHTML = '<span style="color: #ff8080; font-size: 13px;">Failed</span>';
    statusEl.textContent = e.message || 'Something went wrong.';
  }
}

function loadOriginalImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      originalCanvas.width = img.naturalWidth;
      originalCanvas.height = img.naturalHeight;
      originalCtx.drawImage(img, 0, 0);
      resolve(img);
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

function initResultFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      imgWidth = img.naturalWidth;
      imgHeight = img.naturalHeight;

      resultBox.innerHTML = '';
      resultCanvas = document.createElement('canvas');
      resultCanvas.width = imgWidth;
      resultCanvas.height = imgHeight;
      resultBox.appendChild(resultCanvas);
      resultCtx = resultCanvas.getContext('2d');

      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = imgWidth;
      tempCanvas.height = imgHeight;
      const tempCtx = tempCanvas.getContext('2d');
      tempCtx.drawImage(img, 0, 0);
      const full = tempCtx.getImageData(0, 0, imgWidth, imgHeight);
      baseAlpha = new Uint8ClampedArray(imgWidth * imgHeight);
      for (let i = 0; i < baseAlpha.length; i++) {
        baseAlpha[i] = full.data[i * 4 + 3];
      }

      undoStack = [];
      redoStack = [];
      updateHistoryButtons();
      edgeSlider.value = 0;
      featherSlider.value = 0;
      edgeValue.textContent = '0';
      featherValue.textContent = '0';
      renderResult();

      refinePanel.style.display = 'block';
      resolve();
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(blob);
  });
}

function renderResult() {
  const edge = Number(edgeSlider.value);
  const feather = Number(featherSlider.value);
  edgeValue.textContent = edge;
  featherValue.textContent = feather;

  let alpha = ImageOps.erodeDilate(baseAlpha, imgWidth, imgHeight, edge);
  alpha = ImageOps.featherAlpha(alpha, imgWidth, imgHeight, feather);

  const origData = originalCtx.getImageData(0, 0, imgWidth, imgHeight);
  const out = resultCtx.createImageData(imgWidth, imgHeight);
  for (let i = 0; i < imgWidth * imgHeight; i++) {
    out.data[i * 4] = origData.data[i * 4];
    out.data[i * 4 + 1] = origData.data[i * 4 + 1];
    out.data[i * 4 + 2] = origData.data[i * 4 + 2];
    out.data[i * 4 + 3] = alpha[i];
  }
  resultCtx.putImageData(out, 0, 0);
}

function scheduleRenderResult() {
  clearTimeout(sliderDebounceTimer);
  sliderDebounceTimer = setTimeout(() => {
    renderResult();
  }, 80);
}

function updateHistoryButtons() {
  undoBtn.disabled = undoStack.length === 0;
  redoBtn.disabled = redoStack.length === 0;
}
```

Note: `updateHistoryButtons` is added now (not Task 5) because `initResultFromBlob` already calls it to set the initial disabled state.

- [ ] **Step 6: Modify `static/app.js`** — replace the `resetBtn` click handler with:

```javascript
resetBtn.addEventListener('click', () => {
  previews.style.display = 'none';
  actions.style.display = 'none';
  refinePanel.style.display = 'none';
  statusEl.textContent = '';
  fileInput.value = '';
  resultBox.innerHTML = '<span style="color: var(--muted); font-size: 13px;">Processing…</span>';
  downloadBtn.disabled = true;
  resultCanvas = null;
  resultCtx = null;
  baseAlpha = null;
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
  edgeSlider.value = 0;
  featherSlider.value = 0;
  edgeValue.textContent = '0';
  featherValue.textContent = '0';
});
```

- [ ] **Step 7: Modify `static/app.js`** — replace the `downloadBtn` click handler with:

```javascript
downloadBtn.addEventListener('click', () => {
  if (!resultCanvas) return;
  resultCanvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'background-removed.png';
    a.click();
    URL.revokeObjectURL(url);
  }, 'image/png');
});
```

- [ ] **Step 8: Modify `static/app.js`** — add at the end of the file:

```javascript
edgeSlider.addEventListener('input', () => {
  edgeValue.textContent = edgeSlider.value;
  scheduleRenderResult();
});
featherSlider.addEventListener('input', () => {
  featherValue.textContent = featherSlider.value;
  scheduleRenderResult();
});
```

- [ ] **Step 9: Write `.verify/verify-task3.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

function countOpaque(alphaArray) {
  let n = 0;
  for (const v of alphaArray) if (v > 127) n++;
  return n;
}
function countPartial(alphaArray) {
  let n = 0;
  for (const v of alphaArray) if (v > 0 && v < 255) n++;
  return n;
}

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await uploadAndWaitForResult(page);

    const panelVisible = await page.$eval('#refinePanel', (el) => el.style.display === 'block');
    if (!panelVisible) throw new Error('expected #refinePanel visible after result');
    const hasCanvas = await page.$('#resultBox canvas');
    if (!hasCanvas) throw new Error('expected a <canvas> in #resultBox');

    const readAlpha = async () => page.evaluate(() => {
      const data = resultCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      const alpha = [];
      for (let i = 3; i < data.length; i += 4) alpha.push(data[i]);
      return alpha;
    });

    const baseline = await readAlpha();
    const baselineOpaque = countOpaque(baseline);

    // erode: opaque count should shrink
    await page.evaluate(() => {
      edgeSlider.value = -10;
      edgeSlider.dispatchEvent(new Event('input'));
    });
    await page.waitForTimeout(200);
    const erodedOpaque = countOpaque(await readAlpha());
    if (!(erodedOpaque < baselineOpaque)) {
      throw new Error(`expected erode to shrink opaque count: baseline=${baselineOpaque} eroded=${erodedOpaque}`);
    }

    // dilate: opaque count should grow past baseline
    await page.evaluate(() => {
      edgeSlider.value = 10;
      edgeSlider.dispatchEvent(new Event('input'));
    });
    await page.waitForTimeout(200);
    const dilatedOpaque = countOpaque(await readAlpha());
    if (!(dilatedOpaque > baselineOpaque)) {
      throw new Error(`expected dilate to grow opaque count: baseline=${baselineOpaque} dilated=${dilatedOpaque}`);
    }

    // reset edge, apply feather: partial-alpha pixel count should increase
    await page.evaluate(() => {
      edgeSlider.value = 0;
      edgeSlider.dispatchEvent(new Event('input'));
    });
    await page.waitForTimeout(200);
    const basePartial = countPartial(await readAlpha());
    await page.evaluate(() => {
      featherSlider.value = 10;
      featherSlider.dispatchEvent(new Event('input'));
    });
    await page.waitForTimeout(200);
    const featheredPartial = countPartial(await readAlpha());
    if (!(featheredPartial > basePartial)) {
      throw new Error(`expected feather to increase partial-alpha pixels: base=${basePartial} feathered=${featheredPartial}`);
    }

    console.log('PASS: task3 edge/feather pipeline');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 10: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task3.js`
Expected: `PASS: task3 edge/feather pipeline`

---

### Task 4: Brush painting (erase/restore)

**Files:**
- Modify: `static/app.js`
- Test: `.verify/verify-task4.js`

**Interfaces:**
- Consumes: `resultCanvas`, `resultCtx`, `originalCtx`, `imgWidth`, `imgHeight`, `brushMode`, `brushSize` (Task 3).
- Produces: `pointerToCanvasCoords(evt)`, `stampCircle(cx, cy)`, `paintSegment(from, to)`, `attachCanvasPointerEvents()`, `updateBrushCursor(evt)`. `attachCanvasPointerEvents()` must be called once per new `resultCanvas`.

- [ ] **Step 1: Modify `static/app.js`** — in `initResultFromBlob`, right after `resultCtx = resultCanvas.getContext('2d');`, add:

```javascript
attachCanvasPointerEvents();
```

- [ ] **Step 2: Modify `static/app.js`** — add these functions at the end of the file:

```javascript
function pointerToCanvasCoords(evt) {
  const rect = resultCanvas.getBoundingClientRect();
  const scaleX = resultCanvas.width / rect.width;
  const scaleY = resultCanvas.height / rect.height;
  return {
    x: (evt.clientX - rect.left) * scaleX,
    y: (evt.clientY - rect.top) * scaleY,
  };
}

function stampCircle(cx, cy) {
  const r = brushSize / 2;
  const x0 = Math.max(0, Math.floor(cx - r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const x1 = Math.min(imgWidth - 1, Math.ceil(cx + r));
  const y1 = Math.min(imgHeight - 1, Math.ceil(cy + r));
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  if (w <= 0 || h <= 0) return;

  const resultData = resultCtx.getImageData(x0, y0, w, h);
  const origData = brushMode === 'restore' ? originalCtx.getImageData(x0, y0, w, h) : null;
  const rSq = r * r;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x0 + x) - cx;
      const dy = (y0 + y) - cy;
      if (dx * dx + dy * dy > rSq) continue;
      const i = (y * w + x) * 4;
      if (brushMode === 'erase') {
        resultData.data[i + 3] = 0;
      } else {
        resultData.data[i] = origData.data[i];
        resultData.data[i + 1] = origData.data[i + 1];
        resultData.data[i + 2] = origData.data[i + 2];
        resultData.data[i + 3] = 255;
      }
    }
  }
  resultCtx.putImageData(resultData, x0, y0);
}

function paintSegment(from, to) {
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const step = Math.max(1, brushSize / 4);
  const steps = Math.max(1, Math.ceil(dist / step));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    stampCircle(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t);
  }
}

function updateBrushCursor(evt) {
  const rect = resultCanvas.getBoundingClientRect();
  const displayScale = rect.width / resultCanvas.width;
  const size = brushSize * displayScale;
  brushCursor.style.width = `${size}px`;
  brushCursor.style.height = `${size}px`;
  brushCursor.style.left = `${evt.clientX - size / 2}px`;
  brushCursor.style.top = `${evt.clientY - size / 2}px`;
}

function attachCanvasPointerEvents() {
  resultCanvas.addEventListener('pointerdown', (e) => {
    isPainting = true;
    const p = pointerToCanvasCoords(e);
    lastPaintPoint = p;
    stampCircle(p.x, p.y);
  });
  resultCanvas.addEventListener('pointermove', (e) => {
    updateBrushCursor(e);
    if (!isPainting) return;
    const p = pointerToCanvasCoords(e);
    paintSegment(lastPaintPoint, p);
    lastPaintPoint = p;
  });
  window.addEventListener('pointerup', () => { isPainting = false; lastPaintPoint = null; });
  resultCanvas.addEventListener('pointerleave', () => {
    isPainting = false;
    lastPaintPoint = null;
    brushCursor.style.display = 'none';
  });
  resultCanvas.addEventListener('pointerenter', () => { brushCursor.style.display = 'block'; });
}

eraseBtn.addEventListener('click', () => {
  brushMode = 'erase';
  eraseBtn.classList.add('active');
  restoreBtn.classList.remove('active');
});
restoreBtn.addEventListener('click', () => {
  brushMode = 'restore';
  restoreBtn.classList.add('active');
  eraseBtn.classList.remove('active');
});
brushSizeSlider.addEventListener('input', () => {
  brushSize = Number(brushSizeSlider.value);
  brushSizeValue.textContent = brushSize;
});
```

- [ ] **Step 3: Write `.verify/verify-task4.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await uploadAndWaitForResult(page);

    // Find one opaque canvas-space point and one transparent one, and their
    // page-space coordinates (accounting for canvas CSS scaling).
    const points = await page.evaluate(() => {
      const data = resultCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      let opaque = null, transparent = null;
      for (let i = 0; i < imgWidth * imgHeight; i++) {
        const a = data[i * 4 + 3];
        const x = i % imgWidth, y = Math.floor(i / imgWidth);
        if (a > 200 && !opaque) opaque = { x, y };
        if (a < 50 && !transparent) transparent = { x, y };
        if (opaque && transparent) break;
      }
      const rect = resultCanvas.getBoundingClientRect();
      const scaleX = rect.width / resultCanvas.width;
      const scaleY = rect.height / resultCanvas.height;
      const toPage = (p) => ({
        pageX: rect.left + p.x * scaleX,
        pageY: rect.top + p.y * scaleY,
      });
      return {
        opaque: { ...opaque, ...toPage(opaque) },
        transparent: { ...transparent, ...toPage(transparent) },
      };
    });

    // Erase mode (default) at the opaque point.
    await page.mouse.move(points.opaque.pageX, points.opaque.pageY);
    await page.mouse.down();
    await page.mouse.up();
    const alphaAfterErase = await page.evaluate(
      ({ x, y }) => resultCtx.getImageData(x, y, 1, 1).data[3],
      { x: points.opaque.x, y: points.opaque.y }
    );
    if (alphaAfterErase !== 0) throw new Error(`expected alpha 0 after erase, got ${alphaAfterErase}`);

    // Restore mode at the transparent point.
    await page.click('#restoreBtn');
    await page.mouse.move(points.transparent.pageX, points.transparent.pageY);
    await page.mouse.down();
    await page.mouse.up();
    const result = await page.evaluate(
      ({ x, y }) => {
        const r = resultCtx.getImageData(x, y, 1, 1).data;
        const o = originalCtx.getImageData(x, y, 1, 1).data;
        return { alpha: r[3], rgbMatch: r[0] === o[0] && r[1] === o[1] && r[2] === o[2] };
      },
      { x: points.transparent.x, y: points.transparent.y }
    );
    if (result.alpha !== 255) throw new Error(`expected alpha 255 after restore, got ${result.alpha}`);
    if (!result.rgbMatch) throw new Error('expected restored RGB to match originalCanvas');

    console.log('PASS: task4 brush erase/restore');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 4: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task4.js`
Expected: `PASS: task4 brush erase/restore`

---

### Task 5: Undo/redo for brush strokes

**Files:**
- Modify: `static/app.js`
- Test: `.verify/verify-task5.js`

**Interfaces:**
- Consumes: `undoStack`, `redoStack`, `UNDO_LIMIT`, `updateHistoryButtons()` (Task 3); `resultCtx`, `imgWidth`, `imgHeight` (Task 3).
- Produces: `pushUndoSnapshot()`, `undo()`, `redo()`.

- [ ] **Step 1: Modify `static/app.js`** — in `attachCanvasPointerEvents`, update the `pointerdown` handler to snapshot before painting:

```javascript
resultCanvas.addEventListener('pointerdown', (e) => {
  isPainting = true;
  pushUndoSnapshot();
  const p = pointerToCanvasCoords(e);
  lastPaintPoint = p;
  stampCircle(p.x, p.y);
});
```

- [ ] **Step 2: Modify `static/app.js`** — add these functions and wiring at the end of the file:

```javascript
function pushUndoSnapshot() {
  const snapshot = resultCtx.getImageData(0, 0, imgWidth, imgHeight);
  undoStack.push(snapshot);
  if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
}

function undo() {
  if (undoStack.length === 0) return;
  const current = resultCtx.getImageData(0, 0, imgWidth, imgHeight);
  redoStack.push(current);
  const prev = undoStack.pop();
  resultCtx.putImageData(prev, 0, 0);
  updateHistoryButtons();
}

function redo() {
  if (redoStack.length === 0) return;
  const current = resultCtx.getImageData(0, 0, imgWidth, imgHeight);
  undoStack.push(current);
  const next = redoStack.pop();
  resultCtx.putImageData(next, 0, 0);
  updateHistoryButtons();
}

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);
window.addEventListener('keydown', (e) => {
  if (!resultCanvas) return;
  const ctrlOrCmd = e.ctrlKey || e.metaKey;
  if (!ctrlOrCmd || e.key.toLowerCase() !== 'z') return;
  e.preventDefault();
  if (e.shiftKey) redo(); else undo();
});
```

- [ ] **Step 3: Write `.verify/verify-task5.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await uploadAndWaitForResult(page);

    const undoDisabledInitially = await page.$eval('#undoBtn', (b) => b.disabled);
    if (!undoDisabledInitially) throw new Error('expected undoBtn disabled before any stroke');

    const point = await page.evaluate(() => {
      const data = resultCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      for (let i = 0; i < imgWidth * imgHeight; i++) {
        if (data[i * 4 + 3] > 200) {
          const x = i % imgWidth, y = Math.floor(i / imgWidth);
          const rect = resultCanvas.getBoundingClientRect();
          return {
            x, y,
            pageX: rect.left + x * (rect.width / resultCanvas.width),
            pageY: rect.top + y * (rect.height / resultCanvas.height),
          };
        }
      }
      throw new Error('no opaque pixel found');
    });

    await page.mouse.move(point.pageX, point.pageY);
    await page.mouse.down();
    await page.mouse.up();

    const alphaAfterStroke = await page.evaluate(
      ({ x, y }) => resultCtx.getImageData(x, y, 1, 1).data[3], point
    );
    if (alphaAfterStroke !== 0) throw new Error(`expected 0 alpha after erase stroke, got ${alphaAfterStroke}`);

    const undoEnabled = await page.$eval('#undoBtn', (b) => !b.disabled);
    if (!undoEnabled) throw new Error('expected undoBtn enabled after a stroke');

    await page.click('#undoBtn');
    const alphaAfterUndo = await page.evaluate(
      ({ x, y }) => resultCtx.getImageData(x, y, 1, 1).data[3], point
    );
    if (!(alphaAfterUndo > 200)) throw new Error(`expected alpha restored after undo, got ${alphaAfterUndo}`);

    const redoEnabled = await page.$eval('#redoBtn', (b) => !b.disabled);
    if (!redoEnabled) throw new Error('expected redoBtn enabled after undo');
    const undoDisabledAfter = await page.$eval('#undoBtn', (b) => b.disabled);
    if (!undoDisabledAfter) throw new Error('expected undoBtn disabled after undoing the only stroke');

    await page.click('#redoBtn');
    const alphaAfterRedo = await page.evaluate(
      ({ x, y }) => resultCtx.getImageData(x, y, 1, 1).data[3], point
    );
    if (alphaAfterRedo !== 0) throw new Error(`expected 0 alpha after redo, got ${alphaAfterRedo}`);

    console.log('PASS: task5 undo/redo');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 4: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task5.js`
Expected: `PASS: task5 undo/redo`

---

### Task 6: Slider-after-brush confirm-discard + Reset all

**Files:**
- Modify: `static/app.js`
- Test: `.verify/verify-task6.js`

**Interfaces:**
- Consumes: `undoStack`, `redoStack`, `updateHistoryButtons()`, `renderResult()`, `edgeSlider`, `featherSlider` (earlier tasks).
- Produces: `hasBrushEdits()`, `resetAllRefinements()`; replaces `scheduleRenderResult()` from Task 3 with a version that confirms before discarding brush edits.

- [ ] **Step 1: Modify `static/app.js`** — add near the other module-level state (after `let sliderDebounceTimer = null;`):

```javascript
let committedEdge = 0;
let committedFeather = 0;
```

- [ ] **Step 2: Modify `static/app.js`** — replace the `scheduleRenderResult` function (from Task 3) with:

```javascript
function hasBrushEdits() {
  return undoStack.length > 0 || redoStack.length > 0;
}

function scheduleRenderResult() {
  clearTimeout(sliderDebounceTimer);
  sliderDebounceTimer = setTimeout(() => {
    if (hasBrushEdits()) {
      const proceed = window.confirm('Adjusting Edge/Feather will discard your manual brush edits. Continue?');
      if (!proceed) {
        edgeSlider.value = committedEdge;
        edgeValue.textContent = committedEdge;
        featherSlider.value = committedFeather;
        featherValue.textContent = committedFeather;
        return;
      }
      undoStack = [];
      redoStack = [];
      updateHistoryButtons();
    }
    renderResult();
    committedEdge = Number(edgeSlider.value);
    committedFeather = Number(featherSlider.value);
  }, 80);
}
```

- [ ] **Step 3: Modify `static/app.js`** — in `initResultFromBlob`, right after `renderResult();`, add:

```javascript
committedEdge = 0;
committedFeather = 0;
```

- [ ] **Step 4: Modify `static/app.js`** — add at the end of the file:

```javascript
function resetAllRefinements() {
  edgeSlider.value = 0;
  featherSlider.value = 0;
  committedEdge = 0;
  committedFeather = 0;
  undoStack = [];
  redoStack = [];
  updateHistoryButtons();
  renderResult();
}

resetAllBtn.addEventListener('click', resetAllRefinements);
```

- [ ] **Step 5: Write `.verify/verify-task6.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    page.on('dialog', (d) => d.accept());
    await uploadAndWaitForResult(page);

    const point = await page.evaluate(() => {
      const data = resultCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      for (let i = 0; i < imgWidth * imgHeight; i++) {
        if (data[i * 4 + 3] > 200) {
          const x = i % imgWidth, y = Math.floor(i / imgWidth);
          const rect = resultCanvas.getBoundingClientRect();
          return {
            x, y,
            pageX: rect.left + x * (rect.width / resultCanvas.width),
            pageY: rect.top + y * (rect.height / resultCanvas.height),
          };
        }
      }
      throw new Error('no opaque pixel found');
    });

    // Paint a stroke, creating a brush edit.
    await page.mouse.move(point.pageX, point.pageY);
    await page.mouse.down();
    await page.mouse.up();
    const undoEnabledBefore = await page.$eval('#undoBtn', (b) => !b.disabled);
    if (!undoEnabledBefore) throw new Error('expected a brush edit to exist before touching sliders');

    // Touch the edge slider; the page's dialog handler above auto-accepts the confirm().
    await page.evaluate(() => {
      edgeSlider.value = 10;
      edgeSlider.dispatchEvent(new Event('input'));
    });
    await page.waitForTimeout(200);

    const undoDisabledAfterSlider = await page.$eval('#undoBtn', (b) => b.disabled);
    if (!undoDisabledAfterSlider) throw new Error('expected brush history cleared after confirmed slider change');

    // Reset all: sliders back to 0, history cleared.
    await page.click('#resetAllBtn');
    const edgeVal = await page.$eval('#edgeSlider', (s) => s.value);
    const featherVal = await page.$eval('#featherSlider', (s) => s.value);
    if (edgeVal !== '0' || featherVal !== '0') {
      throw new Error(`expected sliders reset to 0, got edge=${edgeVal} feather=${featherVal}`);
    }
    const undoDisabledAfterReset = await page.$eval('#undoBtn', (b) => b.disabled);
    if (!undoDisabledAfterReset) throw new Error('expected undoBtn disabled after Reset all');

    console.log('PASS: task6 confirm-discard + reset all');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 6: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task6.js`
Expected: `PASS: task6 confirm-discard + reset all`

---

### Task 7: Final polish + full end-to-end regression

**Files:**
- Modify: `static/app.js` (small guard clauses only)
- Test: `.verify/verify-task7.js`

**Interfaces:**
- No new symbols; this task hardens existing behavior and adds the final acceptance test covering the spec's full "Testing / verification" section.

- [ ] **Step 1: Modify `static/app.js`** — guard brush/slider handlers against firing when no image is loaded yet (defensive; the panel is hidden in that state but keyboard shortcuts and stray events shouldn't throw). Update the `keydown` listener added in Task 5 — it already checks `if (!resultCanvas) return;`, so no change needed there. Add the same guard to `attachCanvasPointerEvents`'s `pointermove` cursor update, since it's the one handler that could theoretically fire with a stale `resultCanvas` reference from a previous image during the brief async gap in `initResultFromBlob`. Replace the `pointermove` listener with:

```javascript
resultCanvas.addEventListener('pointermove', (e) => {
  if (!resultCtx) return;
  updateBrushCursor(e);
  if (!isPainting) return;
  const p = pointerToCanvasCoords(e);
  paintSegment(lastPaintPoint, p);
  lastPaintPoint = p;
});
```

- [ ] **Step 2: Write `.verify/verify-task7.js`** — full pipeline exercising every control plus a real download, matching the spec's verification section:

```javascript
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { startServer, uploadAndWaitForResult, PROJECT_DIR } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    page.on('dialog', (d) => d.accept());
    await uploadAndWaitForResult(page);

    // Edge + feather sliders.
    await page.evaluate(() => { edgeSlider.value = -5; edgeSlider.dispatchEvent(new Event('input')); });
    await page.waitForTimeout(150);
    await page.evaluate(() => { featherSlider.value = 5; featherSlider.dispatchEvent(new Event('input')); });
    await page.waitForTimeout(150);

    // Brush: erase then restore.
    const points = await page.evaluate(() => {
      const data = resultCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      let opaque = null, transparent = null;
      for (let i = 0; i < imgWidth * imgHeight; i++) {
        const a = data[i * 4 + 3];
        const x = i % imgWidth, y = Math.floor(i / imgWidth);
        if (a > 200 && !opaque) opaque = { x, y };
        if (a < 50 && !transparent) transparent = { x, y };
        if (opaque && transparent) break;
      }
      const rect = resultCanvas.getBoundingClientRect();
      const toPage = (p) => ({
        pageX: rect.left + p.x * (rect.width / resultCanvas.width),
        pageY: rect.top + p.y * (rect.height / resultCanvas.height),
      });
      return { opaque: { ...opaque, ...toPage(opaque) }, transparent: { ...transparent, ...toPage(transparent) } };
    });
    await page.mouse.move(points.opaque.pageX, points.opaque.pageY);
    await page.mouse.down();
    await page.mouse.up();
    await page.click('#restoreBtn');
    await page.mouse.move(points.transparent.pageX, points.transparent.pageY);
    await page.mouse.down();
    await page.mouse.up();

    // Undo, redo.
    await page.click('#undoBtn');
    await page.click('#redoBtn');

    // Slider touch after brush edits discards them (dialog auto-accepted).
    await page.evaluate(() => { edgeSlider.value = 0; edgeSlider.dispatchEvent(new Event('input')); });
    await page.waitForTimeout(150);

    // Reset all.
    await page.click('#resetAllBtn');

    // Real download, then verify the file with PIL via the project venv.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#downloadBtn'),
    ]);
    const downloadPath = path.join(PROJECT_DIR, '.verify', 'e2e-download.png');
    await download.saveAs(downloadPath);

    const venvPython = path.join(PROJECT_DIR, 'venv', 'bin', 'python3');
    const out = execFileSync(venvPython, ['-c', `
from PIL import Image
im = Image.open("${downloadPath}")
assert im.mode == "RGBA", im.mode
assert im.size[0] > 0 and im.size[1] > 0, im.size
print("OK", im.size, im.mode)
`]).toString().trim();
    if (!out.startsWith('OK')) throw new Error(`unexpected PIL check output: ${out}`);

    fs.unlinkSync(downloadPath);
    console.log('PASS: task7 full end-to-end regression —', out);
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 3: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task7.js`
Expected: `PASS: task7 full end-to-end regression — OK (300, 300) RGBA`

- [ ] **Step 4: Run all previous verification scripts together as a final regression sweep**

Run:
```bash
cd /Users/agungrdhan/Projects/bg-remover
for f in .verify/verify-task*.js; do echo "== $f =="; node "$f" || exit 1; done
```
Expected: every script prints its own `PASS: ...` line, no `FAIL`.
