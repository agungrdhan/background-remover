# Magnifier Loupe + Preview/Edit Modes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a hover magnifier ("loupe") with squircle styling, and split the post-result UI into Preview mode (default, inspect-first, refine panel hidden) and Edit mode (Edit button opens the refine panel; while brushing, a linked loupe over the original panel follows the cursor).

**Architecture:** A new self-contained singleton component `static/loupe.js` (`window.Loupe.show/hide`) renders a 3× magnified view into a 200×200 canvas inside a squircle-styled fixed-position frame, plus a source-marker square. `static/app.js` gains a `mode` variable (`'preview' | 'edit'`), an Edit/Done button, gates the existing brush handlers behind Edit mode, and wires pointer events to the loupe. Spec: `docs/superpowers/specs/2026-07-08-loupe-preview-design.md`.

**Tech Stack:** Vanilla JS, Canvas 2D, Pointer Events, CSS `corner-shape: squircle` with `border-radius` fallback. No new dependency.

## Global Constraints

- No changes to `app.py`, `static/imageOps.js`, or the refine pipeline logic (sliders, brush, undo/redo internals unchanged — only *when* brush handlers are active changes).
- Loupe: 200×200 px frame, fixed 3× zoom, `border-radius: 28px` + `corner-shape: squircle`, `pointer-events: none` on all loupe elements.
- Preview mode is the default whenever a new result arrives. Edit/Done toggling never resets slider/brush/undo state; a new image upload still resets everything exactly as today.
- In Edit mode the result canvas is 100% brush (no loupe on it); the linked loupe appears over the **original** panel, sampling `originalCanvas`, following the cursor. In Preview mode the result canvas shows the loupe (sampling the live result, checkerboard behind) and painting is disabled.
- Hovering the original panel directly shows its loupe on plain hover in **both** modes.
- This project has no git repo. **Do not run any git command.** Skip commit steps; just save files.
- Verification uses the existing gitignored `.verify/` Playwright harness (`helpers.js` exports `startServer()`, `uploadAndWaitForResult(page)`, `PROJECT_DIR`). `startServer()` uses the fast `u2netp` model. Do not install anything new.
- Note on spec deviation: the spec's `Loupe.show` sketch listed `anchorX`/`anchorY` params; this plan derives the on-screen position internally from `srcX`/`srcY` + `anchorEl`'s bounding rect instead (the anchor element always displays the source content at uniform scale, so the mapping is unambiguous). Deliberate simplification, not an oversight.

---

### Task 1: `static/loupe.js` component + CSS + component test

**Files:**
- Create: `static/loupe.js`
- Modify: `static/index.html` (loupe CSS after the `#brushCursor` rule; `<script src="/static/loupe.js">` before `app.js`)
- Test: `.verify/verify-loupe-component.js`

**Interfaces:**
- Consumes: nothing from `app.js` (fully standalone; test drives it directly via `page.evaluate` using the page's existing `originalCanvas` global).
- Produces: `window.Loupe.show({ sourceCanvas, srcX, srcY, anchorEl, checkerboard })` and `window.Loupe.hide()`. `sourceCanvas` is any canvas; `srcX`/`srcY` are source-pixel coordinates (center of sampled region); `anchorEl` is the on-screen element displaying that source content (used to place the marker/frame); `checkerboard: true` paints a checkerboard behind the zoomed content. Elements created lazily on first `show()`: `#loupeFrame` (containing `#loupeCanvas`) and `#loupeMarker`, appended to `<body>`. Task 2 calls exactly this API.

- [ ] **Step 1: Create `static/loupe.js`**

```javascript
(function (global) {
  const SIZE = 200;   // loupe frame width/height in CSS px
  const ZOOM = 3;     // magnification factor
  const OFFSET = 16;  // gap between marker and frame

  let frame = null;
  let loupeCtx = null;
  let marker = null;

  function ensureElements() {
    if (frame) return;
    frame = document.createElement('div');
    frame.id = 'loupeFrame';
    const canvas = document.createElement('canvas');
    canvas.id = 'loupeCanvas';
    canvas.width = SIZE;
    canvas.height = SIZE;
    frame.appendChild(canvas);
    loupeCtx = canvas.getContext('2d');
    marker = document.createElement('div');
    marker.id = 'loupeMarker';
    document.body.appendChild(frame);
    document.body.appendChild(marker);
  }

  function drawCheckerboard() {
    const cell = 10;
    loupeCtx.fillStyle = '#1a1c22';
    loupeCtx.fillRect(0, 0, SIZE, SIZE);
    loupeCtx.fillStyle = '#222222';
    for (let y = 0; y < SIZE / cell; y++) {
      for (let x = 0; x < SIZE / cell; x++) {
        if ((x + y) % 2 === 0) loupeCtx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  }

  function show({ sourceCanvas, srcX, srcY, anchorEl, checkerboard }) {
    ensureElements();

    const srcW = SIZE / ZOOM;
    const sx = Math.max(0, Math.min(sourceCanvas.width - srcW, srcX - srcW / 2));
    const sy = Math.max(0, Math.min(sourceCanvas.height - srcW, srcY - srcW / 2));

    loupeCtx.clearRect(0, 0, SIZE, SIZE);
    if (checkerboard) drawCheckerboard();
    loupeCtx.drawImage(sourceCanvas, sx, sy, srcW, srcW, 0, 0, SIZE, SIZE);

    // Marker: the sampled square, in the anchor element's on-screen space.
    const rect = anchorEl.getBoundingClientRect();
    const scaleX = rect.width / sourceCanvas.width;
    const scaleY = rect.height / sourceCanvas.height;
    const markerSize = srcW * scaleX;
    const screenX = rect.left + srcX * scaleX;
    const screenY = rect.top + srcY * scaleY;
    marker.style.width = `${markerSize}px`;
    marker.style.height = `${markerSize}px`;
    marker.style.left = `${screenX - markerSize / 2}px`;
    marker.style.top = `${screenY - markerSize / 2}px`;
    marker.style.display = 'block';

    // Frame: offset down-right of the marker; flip sides when it would
    // overflow the viewport; never closer than 8px to an edge.
    let fx = screenX + markerSize / 2 + OFFSET;
    let fy = screenY + markerSize / 2 + OFFSET;
    if (fx + SIZE > window.innerWidth - 8) fx = screenX - markerSize / 2 - OFFSET - SIZE;
    if (fy + SIZE > window.innerHeight - 8) fy = screenY - markerSize / 2 - OFFSET - SIZE;
    frame.style.left = `${Math.max(8, fx)}px`;
    frame.style.top = `${Math.max(8, fy)}px`;
    frame.style.display = 'block';
  }

  function hide() {
    if (!frame) return;
    frame.style.display = 'none';
    marker.style.display = 'none';
  }

  global.Loupe = { show, hide };
})(window);
```

- [ ] **Step 2: Modify `static/index.html`** — add this CSS right after the `#brushCursor { ... }` rule (currently ending at line 106), before `</style>`:

```css
  #loupeFrame {
    position: fixed;
    width: 200px;
    height: 200px;
    border: 1px solid var(--border);
    border-radius: 28px;
    corner-shape: squircle;
    overflow: hidden;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55);
    pointer-events: none;
    display: none;
    z-index: 20;
    background: var(--panel);
  }
  #loupeFrame canvas { display: block; }
  #loupeMarker {
    position: fixed;
    border: 1px solid rgba(255, 255, 255, 0.9);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.5);
    pointer-events: none;
    display: none;
    z-index: 19;
  }
  #originalImg { cursor: none; }
```

- [ ] **Step 3: Modify `static/index.html`** — add the loupe script tag before `app.js` (currently line 171), so the script block reads:

```html
<script src="/static/imageOps.js"></script>
<script src="/static/loupe.js"></script>
<script src="/static/app.js"></script>
```

- [ ] **Step 4: Write `.verify/verify-loupe-component.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await uploadAndWaitForResult(page);

    // Drive the component directly: sample the original canvas at a point
    // well away from edges (no clamping), then compare the loupe canvas's
    // center pixel against the source pixel at that exact point.
    const result = await page.evaluate(() => {
      const srcX = Math.floor(originalCanvas.width / 2);
      const srcY = Math.floor(originalCanvas.height / 2);
      Loupe.show({
        sourceCanvas: originalCanvas,
        srcX, srcY,
        anchorEl: originalImg,
        checkerboard: false,
      });
      const frame = document.getElementById('loupeFrame');
      const marker = document.getElementById('loupeMarker');
      const loupeCanvas = document.getElementById('loupeCanvas');
      const lctx = loupeCanvas.getContext('2d');
      const center = lctx.getImageData(100, 100, 1, 1).data;
      const src = originalCanvas.getContext('2d').getImageData(srcX, srcY, 1, 1).data;
      const frameRect = frame.getBoundingClientRect();
      return {
        frameVisible: frame.style.display === 'block',
        markerVisible: marker.style.display === 'block',
        center: [center[0], center[1], center[2]],
        src: [src[0], src[1], src[2]],
        frameInViewport:
          frameRect.left >= 0 && frameRect.top >= 0 &&
          frameRect.right <= window.innerWidth && frameRect.bottom <= window.innerHeight,
      };
    });

    if (!result.frameVisible) throw new Error('expected #loupeFrame visible after Loupe.show');
    if (!result.markerVisible) throw new Error('expected #loupeMarker visible after Loupe.show');
    if (!result.frameInViewport) throw new Error('expected loupe frame fully inside the viewport');
    for (let c = 0; c < 3; c++) {
      if (Math.abs(result.center[c] - result.src[c]) > 8) {
        throw new Error(`loupe center pixel ${result.center} should match source pixel ${result.src} (channel ${c} off by >8)`);
      }
    }

    const hidden = await page.evaluate(() => {
      Loupe.hide();
      return document.getElementById('loupeFrame').style.display === 'none' &&
             document.getElementById('loupeMarker').style.display === 'none';
    });
    if (!hidden) throw new Error('expected Loupe.hide to hide frame and marker');

    console.log('PASS: loupe component renders magnified content and hides cleanly');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 5: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-loupe-component.js`
Expected: `PASS: loupe component renders magnified content and hides cleanly`

- [ ] **Step 6: Quick regression check that adding the script tag broke nothing**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task1.js && node .verify/verify-task3.js`
Expected: both print their `PASS: ...` lines (Task 1 of this plan changes no `app.js` behavior).

---

### Task 2: Preview/Edit modes + loupe wiring in `app.js`

**Files:**
- Modify: `static/index.html` (Edit button in the actions row)
- Modify: `static/app.js` (mode state, Edit/Done toggle, brush gating, loupe wiring, reset flows)
- Test: `.verify/verify-loupe-modes.js`

**Interfaces:**
- Consumes: `window.Loupe.show({ sourceCanvas, srcX, srcY, anchorEl, checkerboard })` / `window.Loupe.hide()` (Task 1); all existing `app.js` globals (`mode` is new; `originalCanvas`, `originalImg`, `resultCanvas`, `resultCtx`, `refinePanel`, `brushCursor`, `pointerToCanvasCoords`, `pushUndoSnapshot`, `paintSegment`, `stampCircle`, `updateBrushCursor` are pre-existing).
- Produces: `setMode(newMode)` (`'preview' | 'edit'`), module-level `let mode`, element ref `editBtn`. Task 3's test updates rely on `#editBtn` existing and `page.click('#editBtn')` entering Edit mode.

- [ ] **Step 1: Modify `static/index.html`** — add the Edit button inside the actions row (currently lines 161-164), after the download button:

```html
    <div class="actions" id="actions" style="display:none;">
      <button id="downloadBtn" disabled>Download PNG</button>
      <button class="secondary" id="editBtn" style="display:none;" type="button">Edit</button>
      <button class="secondary" id="resetBtn">Choose another image</button>
    </div>
```

- [ ] **Step 2: Modify `static/app.js`** — add the element ref after `const brushCursor = document.getElementById('brushCursor');` (line 24):

```javascript
const editBtn = document.getElementById('editBtn');
```

- [ ] **Step 3: Modify `static/app.js`** — add mode state after `let committedFeather = 0;` (line 43):

```javascript
let mode = 'preview'; // 'preview' | 'edit'
```

- [ ] **Step 4: Modify `static/app.js`** — add `setMode` and the Edit/Done click handler at the end of the file (after the `resetAllBtn.addEventListener` line):

```javascript
function setMode(newMode) {
  mode = newMode;
  if (mode === 'edit') {
    refinePanel.style.display = 'block';
    editBtn.textContent = 'Done';
  } else {
    refinePanel.style.display = 'none';
    editBtn.textContent = 'Edit';
    brushCursor.style.display = 'none';
  }
  Loupe.hide();
}

editBtn.addEventListener('click', () => {
  setMode(mode === 'edit' ? 'preview' : 'edit');
});

originalImg.addEventListener('pointermove', (e) => {
  if (!originalCanvas.width) return;
  const rect = originalImg.getBoundingClientRect();
  const srcX = (e.clientX - rect.left) * (originalCanvas.width / rect.width);
  const srcY = (e.clientY - rect.top) * (originalCanvas.height / rect.height);
  Loupe.show({ sourceCanvas: originalCanvas, srcX, srcY, anchorEl: originalImg, checkerboard: false });
});
originalImg.addEventListener('pointerleave', () => Loupe.hide());
```

- [ ] **Step 5: Modify `static/app.js`** — in `initResultFromBlob`, replace the line `refinePanel.style.display = 'block';` (line 166) with:

```javascript
      editBtn.style.display = 'inline-block';
      setMode('preview');
```

- [ ] **Step 6: Modify `static/app.js`** — in the `resetBtn` click handler, add after `downloadBtn.disabled = true;` (line 63):

```javascript
  editBtn.style.display = 'none';
  setMode('preview');
```

- [ ] **Step 7: Modify `static/app.js`** — in `handleFile`, add after `downloadBtn.disabled = true;` (line 85, the pre-fetch reset section):

```javascript
  editBtn.style.display = 'none';
  setMode('preview');
```

and in the `catch` block, add after `updateHistoryButtons();` (line 111):

```javascript
    editBtn.style.display = 'none';
    setMode('preview');
```

- [ ] **Step 8: Modify `static/app.js`** — replace the entire `attachCanvasPointerEvents` function (lines 334-356) with:

```javascript
function attachCanvasPointerEvents() {
  resultCanvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'edit') return;
    isPainting = true;
    pushUndoSnapshot();
    const p = pointerToCanvasCoords(e);
    lastPaintPoint = p;
    stampCircle(p.x, p.y);
  });
  resultCanvas.addEventListener('pointermove', (e) => {
    if (!resultCtx) return;
    const p = pointerToCanvasCoords(e);
    if (mode === 'edit') {
      updateBrushCursor(e);
      Loupe.show({ sourceCanvas: originalCanvas, srcX: p.x, srcY: p.y, anchorEl: originalImg, checkerboard: false });
      if (!isPainting) return;
      paintSegment(lastPaintPoint, p);
      lastPaintPoint = p;
    } else {
      Loupe.show({ sourceCanvas: resultCanvas, srcX: p.x, srcY: p.y, anchorEl: resultCanvas, checkerboard: true });
    }
  });
  resultCanvas.addEventListener('pointerleave', () => {
    isPainting = false;
    lastPaintPoint = null;
    brushCursor.style.display = 'none';
    Loupe.hide();
  });
  resultCanvas.addEventListener('pointerenter', () => {
    if (mode === 'edit') brushCursor.style.display = 'block';
  });
}
```

- [ ] **Step 9: Modify `static/app.js`** — gate the undo/redo keyboard shortcut on Edit mode: in the `window.addEventListener('keydown', ...)` handler (line 404-410), change

```javascript
  if (!resultCanvas) return;
```

to

```javascript
  if (!resultCanvas || mode !== 'edit') return;
```

- [ ] **Step 10: Write `.verify/verify-loupe-modes.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await uploadAndWaitForResult(page);

    // 1. Preview mode is the default: Edit button visible, panel hidden.
    const initial = await page.evaluate(() => ({
      editVisible: editBtn.style.display !== 'none',
      editLabel: editBtn.textContent,
      panelDisplay: refinePanel.style.display,
    }));
    if (!initial.editVisible || initial.editLabel !== 'Edit') throw new Error(`expected visible Edit button, got ${JSON.stringify(initial)}`);
    if (initial.panelDisplay !== 'none') throw new Error(`expected refine panel hidden by default, got display=${initial.panelDisplay}`);

    // Locate an opaque point (for brush checks) and a transparent background
    // point away from image edges (for loupe source-identity checks).
    const points = await page.evaluate(() => {
      const data = resultCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      const odata = originalCanvas.getContext('2d').getImageData(0, 0, imgWidth, imgHeight).data;
      const margin = 40;
      let opaque = null, transparent = null;
      for (let y = margin; y < imgHeight - margin; y++) {
        for (let x = margin; x < imgWidth - margin; x++) {
          const i = y * imgWidth + x;
          const a = data[i * 4 + 3];
          if (a > 200 && !opaque) opaque = { x, y };
          // Transparent probe must have an original color far from the loupe's
          // checkerboard grays (~rgb(34,34,34)), so "loupe shows checkerboard,
          // not the original color" is a meaningful, non-flaky distinction.
          if (a < 30 && !transparent) {
            const or = odata[i * 4], og = odata[i * 4 + 1], ob = odata[i * 4 + 2];
            if (Math.hypot(or - 34, og - 34, ob - 34) > 60) transparent = { x, y };
          }
          if (opaque && transparent) break;
        }
        if (opaque && transparent) break;
      }
      const rect = resultCanvas.getBoundingClientRect();
      const toPage = (p) => ({
        pageX: rect.left + p.x * (rect.width / resultCanvas.width),
        pageY: rect.top + p.y * (rect.height / resultCanvas.height),
      });
      return { opaque: { ...opaque, ...toPage(opaque) }, transparent: { ...transparent, ...toPage(transparent) } };
    });
    if (!points.opaque || !points.transparent) throw new Error('could not find opaque + transparent probe points');

    // 2. Preview mode: clicking on the result canvas must NOT paint.
    await page.mouse.move(points.opaque.pageX, points.opaque.pageY);
    await page.mouse.down();
    await page.mouse.up();
    const afterPreviewClick = await page.evaluate(({ x, y }) => ({
      alpha: resultCtx.getImageData(x, y, 1, 1).data[3],
      undoDisabled: undoBtn.disabled,
    }), points.opaque);
    if (afterPreviewClick.alpha <= 200) throw new Error('preview-mode click must not erase pixels');
    if (!afterPreviewClick.undoDisabled) throw new Error('preview-mode click must not push an undo snapshot');

    // 3. Preview mode: hovering the result shows the loupe sampling the RESULT
    // (transparent point -> checkerboard grays, NOT the original photo's color).
    await page.mouse.move(points.transparent.pageX, points.transparent.pageY);
    const previewLoupe = await page.evaluate(({ x, y }) => {
      const lctx = document.getElementById('loupeCanvas').getContext('2d');
      const c = lctx.getImageData(100, 100, 1, 1).data;
      const o = originalCanvas.getContext('2d').getImageData(x, y, 1, 1).data;
      return {
        visible: document.getElementById('loupeFrame').style.display === 'block',
        center: [c[0], c[1], c[2]],
        orig: [o[0], o[1], o[2]],
      };
    }, points.transparent);
    if (!previewLoupe.visible) throw new Error('expected loupe visible on preview-mode hover');
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (dist(previewLoupe.center, previewLoupe.orig) < 30) {
      throw new Error(`preview loupe at a transparent point should show checkerboard, not the original color (center=${previewLoupe.center} orig=${previewLoupe.orig})`);
    }

    // 4. Enter Edit mode.
    await page.click('#editBtn');
    const editState = await page.evaluate(() => ({
      label: editBtn.textContent,
      panelDisplay: refinePanel.style.display,
    }));
    if (editState.label !== 'Done' || editState.panelDisplay !== 'block') throw new Error(`expected Edit mode (Done + panel visible), got ${JSON.stringify(editState)}`);

    // 5. Edit mode: brushing works (default erase) and pushes undo history.
    await page.mouse.move(points.opaque.pageX, points.opaque.pageY);
    await page.mouse.down();
    await page.mouse.up();
    const afterStroke = await page.evaluate(({ x, y }) => ({
      alpha: resultCtx.getImageData(x, y, 1, 1).data[3],
      undoDisabled: undoBtn.disabled,
    }), points.opaque);
    if (afterStroke.alpha !== 0) throw new Error(`edit-mode stroke should erase (alpha 0), got ${afterStroke.alpha}`);
    if (afterStroke.undoDisabled) throw new Error('edit-mode stroke should enable undo');

    // 6. Edit mode: hovering the result shows the LINKED loupe — content
    // sampled from originalCanvas, marker anchored over the original panel.
    await page.mouse.move(points.transparent.pageX, points.transparent.pageY);
    const linked = await page.evaluate(({ x, y }) => {
      const lctx = document.getElementById('loupeCanvas').getContext('2d');
      const c = lctx.getImageData(100, 100, 1, 1).data;
      const o = originalCanvas.getContext('2d').getImageData(x, y, 1, 1).data;
      const markerRect = document.getElementById('loupeMarker').getBoundingClientRect();
      const imgRect = originalImg.getBoundingClientRect();
      const mx = markerRect.left + markerRect.width / 2;
      const my = markerRect.top + markerRect.height / 2;
      return {
        visible: document.getElementById('loupeFrame').style.display === 'block',
        center: [c[0], c[1], c[2]],
        orig: [o[0], o[1], o[2]],
        markerOverOriginal: mx >= imgRect.left && mx <= imgRect.right && my >= imgRect.top && my <= imgRect.bottom,
      };
    }, points.transparent);
    if (!linked.visible) throw new Error('expected linked loupe visible while hovering result in Edit mode');
    if (dist(linked.center, linked.orig) > 8) {
      throw new Error(`linked loupe should sample originalCanvas (center=${linked.center} orig=${linked.orig})`);
    }
    if (!linked.markerOverOriginal) throw new Error('linked loupe marker should sit over the original panel');

    // 7. Done returns to Preview with edit state preserved.
    await page.click('#editBtn');
    const backToPreview = await page.evaluate(() => ({
      label: editBtn.textContent,
      panelDisplay: refinePanel.style.display,
      undoDisabled: undoBtn.disabled,
    }));
    if (backToPreview.label !== 'Edit' || backToPreview.panelDisplay !== 'none') throw new Error(`expected return to Preview, got ${JSON.stringify(backToPreview)}`);
    if (backToPreview.undoDisabled) throw new Error('Done must preserve brush/undo state, not reset it');

    console.log('PASS: preview/edit modes and loupe wiring behave correctly');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 11: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-loupe-modes.js`
Expected: `PASS: preview/edit modes and loupe wiring behave correctly`

(Do NOT run the older verify-task3..7 scripts yet — they assume the refine panel auto-shows and will fail until Task 3 updates them. That known breakage is Task 3's job, not a defect in this task.)

---

### Task 3: Update existing tests for the new gating + full regression sweep

The pre-existing tests assume the refine panel is visible immediately after a result. Under the new design they must enter Edit mode first. Test-only changes; no application code may be touched in this task.

**Files:**
- Modify: `.verify/verify-task3.js`, `.verify/verify-task4.js`, `.verify/verify-task5.js`, `.verify/verify-task6.js`, `.verify/verify-task7.js`, `.verify/verify-fix-refetch-failure.js`
- Unchanged (verify they still pass as-is): `.verify/verify-task1.js`, `.verify/verify-task2.js`, `.verify/verify-decontaminate.js`, `.verify/verify-decontaminate-browser.js`, `.verify/verify-decontaminate-interior.js`, `.verify/verify-loupe-component.js`, `.verify/verify-loupe-modes.js`

**Interfaces:**
- Consumes: `#editBtn` and Edit-mode gating (Task 2).
- Produces: nothing new — a fully green 13-script sweep.

- [ ] **Step 1: Update `.verify/verify-task3.js`** — replace its refine-panel-visible assertion:

```javascript
    const panelVisible = await page.$eval('#refinePanel', (el) => el.style.display === 'block');
    if (!panelVisible) throw new Error('expected #refinePanel visible after result');
```

with:

```javascript
    const editVisible = await page.$eval('#editBtn', (el) => el.style.display !== 'none');
    if (!editVisible) throw new Error('expected #editBtn visible after result');
    const panelHidden = await page.$eval('#refinePanel', (el) => el.style.display === 'none');
    if (!panelHidden) throw new Error('expected #refinePanel hidden by default (preview mode)');
    await page.click('#editBtn');
```

- [ ] **Step 2: Update `.verify/verify-task4.js`, `.verify/verify-task5.js`, `.verify/verify-task6.js`, `.verify/verify-task7.js`** — in each file, insert this line immediately after `await uploadAndWaitForResult(page);` (before any coordinates are computed, so entering Edit mode — which changes the page layout by showing the panel — happens before any `getBoundingClientRect` math):

```javascript
    await page.click('#editBtn');
```

- [ ] **Step 3: Update `.verify/verify-fix-refetch-failure.js`** — three edits:

Replace (line 25):
```javascript
      refinePanelVisible: refinePanel.style.display !== 'none',
```
with:
```javascript
      editBtnVisible: editBtn.style.display !== 'none',
```

Replace the corresponding condition (line 27):
```javascript
    if (!stateAfterSuccess.hasResultCanvas || !stateAfterSuccess.hasBaseAlpha || !stateAfterSuccess.refinePanelVisible) {
```
with:
```javascript
    if (!stateAfterSuccess.hasResultCanvas || !stateAfterSuccess.hasBaseAlpha || !stateAfterSuccess.editBtnVisible) {
```

In the `stateAfterFailure` evaluate block (lines 51-57), add alongside the existing fields:
```javascript
      editBtnDisplay: editBtn.style.display,
```
and add after the existing assertions (line 62):
```javascript
    if (stateAfterFailure.editBtnDisplay !== 'none') throw new Error(`expected Edit button hidden after failed re-upload, got display=${stateAfterFailure.editBtnDisplay}`);
```

- [ ] **Step 4: Run the full 13-script regression sweep**

Run:
```bash
cd /Users/agungrdhan/Projects/bg-remover
for f in .verify/verify-task1.js .verify/verify-task2.js .verify/verify-task3.js .verify/verify-task4.js .verify/verify-task5.js .verify/verify-task6.js .verify/verify-task7.js .verify/verify-fix-refetch-failure.js .verify/verify-decontaminate.js .verify/verify-decontaminate-browser.js .verify/verify-decontaminate-interior.js .verify/verify-loupe-component.js .verify/verify-loupe-modes.js; do echo "== $f =="; node "$f" || echo "FAILED: $f"; done
```
Expected: every script prints its own `PASS: ...` line, no `FAILED` lines.
