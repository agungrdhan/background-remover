# Always-On Edge Decontamination Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the light "glow" fringe on dark subjects by running the existing color decontamination on the mask's native transition band even at default slider positions.

**Architecture:** One constant (`BASE_DECONT_RADIUS = 4`) and one changed line in `renderResult()` (`static/app.js`): the decontamination radius becomes `BASE_DECONT_RADIUS + Math.max(0, edge) + feather`, so the already-built pipeline (`ImageOps.decontaminateChannel` + the per-pixel `baseAlpha` confidence blend) now always runs. Spec: `docs/superpowers/specs/2026-07-08-always-on-decontamination-design.md`.

**Tech Stack:** Vanilla JS. No new files, no new dependencies.

## Global Constraints

- Only `static/app.js` may be modified (plus one new test file). No changes to `static/imageOps.js`, `static/loupe.js`, `static/index.html`, or `app.py`.
- `BASE_DECONT_RADIUS` is exactly `4`.
- The compositing loop's `decontRadius > 0` / `else` branch structure stays as-is; the `else` becomes unreachable while the constant is > 0 and is retained deliberately as the fallback if the constant is ever tuned to 0.
- Deep-interior pixels (`baseAlpha === 255`) must still render the exact raw color (guaranteed by the existing `rawWeight` blend — do not touch that loop's math).
- This deliberately supersedes the older spec's "RGB byte-identical to raw at default sliders" guarantee. Alpha behavior at defaults is unchanged.
- This project has no git repo. **Do not run any git command.** Skip commit steps; just save files.
- Verification uses the existing gitignored `.verify/` Playwright harness (`helpers.js` exports `startServer()`, `uploadAndWaitForResult(page)`).

---

### Task 1: Always-on decontamination radius + default-fringe test

**Files:**
- Modify: `static/app.js` (the `renderResult` function and one new module-level constant)
- Test: `.verify/verify-default-decontamination.js` (new)

**Interfaces:**
- Consumes: existing `ImageOps.decontaminateChannel(channel, weight, width, height, radius)`; existing module globals `baseAlpha`, `originalCtx`, `resultCtx`, `imgWidth`, `imgHeight`, `edgeSlider`, `featherSlider`.
- Produces: module-level `const BASE_DECONT_RADIUS = 4;`. No signature changes anywhere.

- [ ] **Step 1: Write the failing test — `.verify/verify-default-decontamination.js`**

```javascript
const { chromium } = require('playwright');
const { startServer, uploadAndWaitForResult } = require('./helpers');

// At DEFAULT slider positions (no Edge, no Feather), the semi-transparent
// fringe of the AI mask must already be color-decontaminated: its rendered
// RGB should be pulled toward nearby confident-foreground color instead of
// keeping the raw original (background-contaminated) color.
(async () => {
  const server = await startServer();
  try {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await uploadAndWaitForResult(page);

    // Confirm sliders are untouched — this test is about the default render.
    const sliders = await page.evaluate(() => ({
      edge: Number(edgeSlider.value),
      feather: Number(featherSlider.value),
    }));
    if (sliders.edge !== 0 || sliders.feather !== 0) {
      throw new Error(`expected default sliders, got ${JSON.stringify(sliders)}`);
    }

    // Find a native-fringe pixel: semi-transparent (alpha 40..215), with a
    // confident-foreground pixel (baseAlpha > 220) within 6px on the same
    // row, whose color differs meaningfully from the fringe pixel's raw
    // original color (otherwise "pulled toward foreground" is unmeasurable).
    const probe = await page.evaluate(() => {
      const odata = originalCtx.getImageData(0, 0, imgWidth, imgHeight).data;
      const margin = 8;
      const MAX_GAP = 6;
      for (let y = margin; y < imgHeight - margin; y++) {
        for (let x = margin + MAX_GAP; x < imgWidth - margin; x++) {
          const i = y * imgWidth + x;
          const a = baseAlpha[i];
          if (a < 40 || a > 215) continue;
          for (let d = 1; d <= MAX_GAP; d++) {
            const j = i - d;
            if (baseAlpha[j] > 220) {
              const raw = [odata[i * 4], odata[i * 4 + 1], odata[i * 4 + 2]];
              const fg = [odata[j * 4], odata[j * 4 + 1], odata[j * 4 + 2]];
              const diff = Math.hypot(raw[0] - fg[0], raw[1] - fg[1], raw[2] - fg[2]);
              if (diff > 40) {
                return { x, y, raw, fg };
              }
            }
          }
        }
      }
      return null;
    });
    if (!probe) throw new Error('no suitable native-fringe pixel found (semi-transparent, near contrasting confident foreground)');

    const rendered = await page.evaluate(({ x, y }) => {
      const d = resultCtx.getImageData(x, y, 1, 1).data;
      return [d[0], d[1], d[2]];
    }, probe);

    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const renderedToFg = dist(rendered, probe.fg);
    const rawToFg = dist(probe.raw, probe.fg);

    if (!(renderedToFg < rawToFg)) {
      throw new Error(
        `expected default-render fringe pixel (${probe.x},${probe.y}) to be pulled toward foreground: ` +
        `rendered=[${rendered}] raw=[${probe.raw}] fg=[${probe.fg}] ` +
        `(dist rendered->fg ${renderedToFg.toFixed(1)} should be < raw->fg ${rawToFg.toFixed(1)})`
      );
    }

    console.log('PASS: default render decontaminates the native fringe (no slider input needed)');
    await browser.close();
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
```

- [ ] **Step 2: Run it to verify it fails against current behavior**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-default-decontamination.js`
Expected: `FAIL Error: expected default-render fringe pixel ... to be pulled toward foreground` — at default sliders the current code renders raw original RGB, so `renderedToFg` equals `rawToFg` (within rounding), failing the strict `<` comparison.

(If it instead fails with `no suitable native-fringe pixel found`, STOP and report — that means the probe thresholds don't match the current mask and the test needs adjusting, not the app.)

- [ ] **Step 3: Modify `static/app.js`** — add the constant after the line `let mode = 'preview'; // 'preview' | 'edit'`:

```javascript
// Always decontaminate the mask's native transition band (~2-4px wide) even
// with sliders untouched, so dark subjects don't ship with a light fringe.
const BASE_DECONT_RADIUS = 4;
```

- [ ] **Step 4: Modify `static/app.js`** — in `renderResult()`, change the line

```javascript
  const decontRadius = Math.max(0, edge) + feather;
```

to

```javascript
  const decontRadius = BASE_DECONT_RADIUS + Math.max(0, edge) + feather;
```

No other changes to `renderResult()` — the channel extraction, `decontaminateChannel` calls, and the `rawWeight` blend loop stay byte-identical.

- [ ] **Step 5: Run the new test to verify it passes**

Run: `cd /Users/agungrdhan/Projects/bg-remover && node .verify/verify-default-decontamination.js`
Expected: `PASS: default render decontaminates the native fringe (no slider input needed)`

- [ ] **Step 6: Run the full existing regression sweep (now 14 scripts)**

Run:
```bash
cd /Users/agungrdhan/Projects/bg-remover
for f in .verify/verify-task1.js .verify/verify-task2.js .verify/verify-task3.js .verify/verify-task4.js .verify/verify-task5.js .verify/verify-task6.js .verify/verify-task7.js .verify/verify-fix-refetch-failure.js .verify/verify-decontaminate.js .verify/verify-decontaminate-browser.js .verify/verify-decontaminate-interior.js .verify/verify-loupe-component.js .verify/verify-loupe-modes.js .verify/verify-default-decontamination.js; do echo "== $f =="; node "$f" || echo "FAILED: $f"; done
```
Expected: every script prints its own `PASS: ...` line, no `FAILED` lines. If the per-tool-call time limit is hit, run the scripts in smaller groups — what matters is that each individually passes.

Notes on why the existing guards should hold (verify, don't assume):
- `verify-decontaminate-interior.js`: interior pixel has `baseAlpha === 255` → `rawWeight = 1` → exact raw color regardless of `decontRadius`. Must still pass.
- `verify-task7.js`: its pixel-fidelity check samples an opaque pixel → same exactness argument. Must still pass.
- `verify-task4.js` / `verify-task5.js`: brush tests read/write alpha at opaque/transparent points; the restore-mode RGB check compares against `originalCtx` at a brush-restored pixel, which `stampCircle` writes directly (bypassing the blend). Must still pass.
- `verify-loupe-modes.js`: its preview-loupe check asserts the loupe at a transparent point shows checkerboard-ish color ≥30 away from the original color; decontaminated fringe RGB doesn't change that (alpha there is < 30, so the loupe shows ≥88% checkerboard). Must still pass.

If any existing script fails, STOP and report the failure verbatim rather than adjusting that test yourself — the reviewer/controller decides whether the test or the change is wrong.
