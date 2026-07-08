# Color Decontamination Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the Edge/Feather sliders from revealing raw background color (visible as a white/light halo on light-background photos) by recoloring newly-grown/blended boundary pixels from nearby actual-foreground color instead of the raw original pixel.

**Architecture:** A new pure function `decontaminateChannel` in `static/imageOps.js` computes an alpha-weighted average of a color channel (premultiplied-by-weight box blur, divided by blurred weight), reusing the existing private `boxBlur1D` helper. `renderResult()` in `static/app.js` uses it for R/G/B whenever `Math.max(0, edge) + feather > 0`, leaving the alpha pipeline and the brush untouched.

**Tech Stack:** Vanilla JS, Canvas 2D `Uint8ClampedArray` pixel arrays. No new dependency.

## Global Constraints

- No changes to `app.py` or the `/api/remove-background` API contract.
- No changes to the brush (`stampCircle`) — Restore must keep using the raw original pixel, unchanged.
- No new UI control — this is an automatic correction, not a user-facing toggle.
- Decontamination radius is exactly `Math.max(0, edge) + feather`; when that's `0`, behavior must be byte-identical to today (raw `origData` RGB).
- Divide-by-near-zero fallback threshold is `4` (on the 0-255 `blurredWeight` scale): below it, use the raw channel value instead of dividing.
- This project has no git repo. **Do not run any git command.** Skip commit steps; just save files.
- Verification uses the existing gitignored `.verify/` Playwright harness (already set up: `helpers.js` exports `startServer()`, `uploadAndWaitForResult(page)`, `BASE_URL`). Do not install a new test framework.

---

### Task 1: `decontaminateChannel` pure function in `static/imageOps.js`

**Files:**
- Modify: `static/imageOps.js` (add function + export)
- Test: `.verify/verify-decontaminate.js` (new, plain Node — pure function, no browser needed, same pattern as the existing `imageOps.js` tests)

**Interfaces:**
- Consumes: the existing private `boxBlur1D(src, width, height, radius, horizontal)` helper already defined in `static/imageOps.js` (not exported, called directly since this function lives in the same file/closure).
- Produces: `ImageOps.decontaminateChannel(channel, weight, width, height, radius)` → `Uint8ClampedArray`. `channel` and `weight` are both single-channel `Uint8ClampedArray`s of length `width*height`; `radius` is a non-negative integer. Later tasks call this once per R/G/B channel, always passing `baseAlpha` as `weight`.

- [ ] **Step 1: Write the failing test — `.verify/verify-decontaminate.js`**

```javascript
const assert = require('assert');
const { decontaminateChannel } = require('../static/imageOps.js');

const width = 5, height = 1;
// baseAlpha-style weight: only the center pixel is foreground
const weight = Uint8ClampedArray.from([0, 0, 255, 0, 0]);
// a color channel: background pixels are light (250), foreground is dark (50)
const channel = Uint8ClampedArray.from([250, 250, 50, 250, 250]);

// radius 0 must be a true no-op passthrough
const passthrough = decontaminateChannel(channel, weight, width, height, 0);
assert.deepStrictEqual(Array.from(passthrough), [250, 250, 50, 250, 250]);

// radius 1: background-side pixels must be pulled toward the foreground color (50),
// not left at the raw background color (250) — these are the exact values produced
// by the reference implementation below, verified by direct execution.
const result = decontaminateChannel(channel, weight, width, height, 1);
assert.deepStrictEqual(Array.from(result), [51, 49, 50, 49, 51]);

// every decontaminated value must end up far closer to the foreground color (50)
// than to the raw background color (250)
for (const v of Array.from(result)) {
  assert.ok(
    Math.abs(v - 50) < Math.abs(v - 250),
    `expected ${v} to be closer to foreground(50) than background(250)`
  );
}

console.log('PASS: imageOps.js decontaminateChannel tests');
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-decontaminate.js`
Expected: `TypeError: decontaminateChannel is not a function` (or similar — the export doesn't exist yet)

- [ ] **Step 3: Modify `static/imageOps.js`** — add this function right after `featherAlpha` (after its closing `}`, before the `const ImageOps = ...` line):

```javascript
  function decontaminateChannel(channel, weight, width, height, radius) {
    if (!radius) return Uint8ClampedArray.from(channel);
    const premult = new Uint8ClampedArray(channel.length);
    for (let i = 0; i < premult.length; i++) {
      premult[i] = (channel[i] * weight[i]) / 255;
    }
    let blurredPremult = premult;
    let blurredWeight = Uint8ClampedArray.from(weight);
    for (let pass = 0; pass < 3; pass++) {
      blurredPremult = boxBlur1D(boxBlur1D(blurredPremult, width, height, radius, true), width, height, radius, false);
      blurredWeight = boxBlur1D(boxBlur1D(blurredWeight, width, height, radius, true), width, height, radius, false);
    }
    const out = new Uint8ClampedArray(channel.length);
    for (let i = 0; i < out.length; i++) {
      out[i] = blurredWeight[i] > 4 ? (blurredPremult[i] * 255) / blurredWeight[i] : channel[i];
    }
    return out;
  }
```

- [ ] **Step 4: Modify `static/imageOps.js`** — update the export line to include the new function:

```javascript
  const ImageOps = { erodeDilate, featherAlpha, decontaminateChannel };
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-decontaminate.js`
Expected: `PASS: imageOps.js decontaminateChannel tests`

- [ ] **Step 6: Regression-check the existing pure-function test still passes**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-task2.js`
Expected: `PASS: task2 imageOps.js pure function tests`

---

### Task 2: Wire decontamination into `renderResult()`

**Files:**
- Modify: `static/app.js:174-192` (the `renderResult` function)
- Test: `.verify/verify-decontaminate-browser.js` (new, Playwright — extends the existing edge/feather regression pattern)

**Interfaces:**
- Consumes: `ImageOps.decontaminateChannel(channel, weight, width, height, radius)` (Task 1); existing module-level `baseAlpha`, `originalCtx`, `resultCtx`, `imgWidth`, `imgHeight`, `edgeSlider`, `featherSlider`, `edgeValue`, `featherValue` (all pre-existing from the original refinement feature).
- Produces: no new symbols — `renderResult()` keeps its exact existing signature (no args) and existing callers (`scheduleRenderResult`, `initResultFromBlob`, `resetAllRefinements`) need no changes.

- [ ] **Step 1: Modify `static/app.js`** — replace the entire `renderResult` function (currently lines 174-192) with:

```javascript
function renderResult() {
  const edge = Number(edgeSlider.value);
  const feather = Number(featherSlider.value);
  edgeValue.textContent = edge;
  featherValue.textContent = feather;

  let alpha = ImageOps.erodeDilate(baseAlpha, imgWidth, imgHeight, edge);
  alpha = ImageOps.featherAlpha(alpha, imgWidth, imgHeight, feather);

  const origData = originalCtx.getImageData(0, 0, imgWidth, imgHeight);
  const decontRadius = Math.max(0, edge) + feather;

  let rCh, gCh, bCh;
  if (decontRadius > 0) {
    const pixelCount = imgWidth * imgHeight;
    const rRaw = new Uint8ClampedArray(pixelCount);
    const gRaw = new Uint8ClampedArray(pixelCount);
    const bRaw = new Uint8ClampedArray(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      rRaw[i] = origData.data[i * 4];
      gRaw[i] = origData.data[i * 4 + 1];
      bRaw[i] = origData.data[i * 4 + 2];
    }
    rCh = ImageOps.decontaminateChannel(rRaw, baseAlpha, imgWidth, imgHeight, decontRadius);
    gCh = ImageOps.decontaminateChannel(gRaw, baseAlpha, imgWidth, imgHeight, decontRadius);
    bCh = ImageOps.decontaminateChannel(bRaw, baseAlpha, imgWidth, imgHeight, decontRadius);
  }

  const out = resultCtx.createImageData(imgWidth, imgHeight);
  for (let i = 0; i < imgWidth * imgHeight; i++) {
    if (decontRadius > 0) {
      out.data[i * 4] = rCh[i];
      out.data[i * 4 + 1] = gCh[i];
      out.data[i * 4 + 2] = bCh[i];
    } else {
      out.data[i * 4] = origData.data[i * 4];
      out.data[i * 4 + 1] = origData.data[i * 4 + 1];
      out.data[i * 4 + 2] = origData.data[i * 4 + 2];
    }
    out.data[i * 4 + 3] = alpha[i];
  }
  resultCtx.putImageData(out, 0, 0);
}
```

- [ ] **Step 2: Write `.verify/verify-decontaminate-browser.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await uploadAndWaitForResult(page);

    // Find a real boundary pair in the actual test image: a background pixel
    // (low baseAlpha) immediately next to a foreground pixel (high baseAlpha).
    const boundary = await page.evaluate(() => {
      const origData = originalCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      for (let y = 1; y < imgHeight - 1; y++) {
        for (let x = 1; x < imgWidth - 1; x++) {
          const i = y * imgWidth + x;
          if (baseAlpha[i] < 30 && baseAlpha[i - 1] > 220) {
            const bgIdx = i, fgIdx = i - 1;
            return {
              x, y,
              rawBg: [origData[bgIdx * 4], origData[bgIdx * 4 + 1], origData[bgIdx * 4 + 2]],
              fg: [origData[fgIdx * 4], origData[fgIdx * 4 + 1], origData[fgIdx * 4 + 2]],
            };
          }
        }
      }
      return null;
    });
    if (!boundary) throw new Error('no background/foreground boundary pixel pair found in test image');

    // Dilate the edge enough to reach that immediately-adjacent boundary pixel.
    await page.evaluate(() => {
      edgeSlider.value = 5;
      edgeSlider.dispatchEvent(new Event('input'));
    });
    await page.waitForTimeout(200);

    const decontaminated = await page.evaluate(
      ({ x, y }) => {
        const d = resultCtx.getImageData(x, y, 1, 1).data;
        return [d[0], d[1], d[2]];
      },
      { x: boundary.x, y: boundary.y }
    );

    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const distToRawBg = dist(decontaminated, boundary.rawBg);
    const distToFg = dist(decontaminated, boundary.fg);

    if (!(distToFg < distToRawBg)) {
      throw new Error(
        `expected decontaminated color [${decontaminated}] closer to foreground [${boundary.fg}] than to raw background [${boundary.rawBg}] ` +
        `(distToFg=${distToFg.toFixed(1)}, distToRawBg=${distToRawBg.toFixed(1)})`
      );
    }

    console.log('PASS: decontamination pulls dilated boundary color toward foreground, not raw background');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 3: Run it**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-decontaminate-browser.js`
Expected: `PASS: decontamination pulls dilated boundary color toward foreground, not raw background`

- [ ] **Step 4: Run the full existing regression sweep to confirm nothing else broke**

Run:
```bash
cd /Users/agungrdhan/Projects/bg-remover
for f in .verify/verify-task1.js .verify/verify-task2.js .verify/verify-task3.js .verify/verify-task4.js .verify/verify-task5.js .verify/verify-task6.js .verify/verify-task7.js .verify/verify-fix-refetch-failure.js .verify/verify-decontaminate.js .verify/verify-decontaminate-browser.js; do echo "== $f =="; node "$f" || echo "FAILED: $f"; done
```
Expected: every script prints its own `PASS: ...` line, no `FAILED`.
