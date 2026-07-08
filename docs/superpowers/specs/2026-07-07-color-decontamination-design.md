# Color decontamination for Edge/Feather refinement — design

## Purpose

The Edge (dilate) and Feather sliders added in the background-refinement
feature grow or soften the alpha mask, but always source RGB from the raw
original photo. When the mask grows or blurs past the AI's original
boundary, the newly-revealed/blended pixels are genuinely background pixels
in the source photo — on light/white-background product photos this shows
up as a visible white halo/glow around the subject. This adds color
decontamination so Edge/Feather no longer reveal raw background color at
the boundary.

## Scope

Frontend-only, confined to the existing refinement pipeline:

- New pure function(s) in `static/imageOps.js`.
- Modify `renderResult()` in `static/app.js` to use them.
- No change to the Restore/Erase brush, which must keep using the raw
  original pixel exactly as today — a manual Restore click is a deliberate
  request for that exact original pixel, and decontaminating it would work
  against the user's intent.
- No change to `/api/remove-background` or `app.py`.

## Architecture

A new pure function in `static/imageOps.js`:

```
decontaminateChannel(valueChannel, weightChannel, width, height, radius)
  -> Uint8ClampedArray
```

Computes an alpha-weighted average of `valueChannel` (one RGB channel),
using `weightChannel` (always `baseAlpha`, the untouched AI mask) as the
weight, reusing the existing private `boxBlur1D` helper already defined in
`imageOps.js` (same 3-pass approach as `featherAlpha`). Exposed alongside
the existing exports as `ImageOps.decontaminateChannel`.

### Algorithm

```
decontRadius = max(0, edge) + feather

if decontRadius > 0:
  for each of R, G, B:
    premultiplied   = channel * weightChannel / 255
    blurredPremult  = boxBlur(premultiplied, decontRadius)   // 3 passes
    blurredWeight   = boxBlur(weightChannel, decontRadius)    // 3 passes, computed once, shared across R/G/B
    decontaminated  = blurredWeight > threshold
                         ? clamp(blurredPremult * 255 / blurredWeight)
                         : channel   // fallback: nothing reliable nearby, keep raw pixel
else:
  decontaminated = channel   // unchanged — matches today's behavior exactly
```

`threshold` is 4 (on the 0-255 `blurredWeight` scale) — below this the
blurred weight is considered too close to zero to divide by safely, so the
raw channel value is used instead (this only matters deep in background
regions far from any foreground, where the raw value is background color
anyway and irrelevant since alpha there will be 0).

### Integration point

`renderResult()` (`static/app.js:174-192`) currently reads RGB directly
from `originalCtx.getImageData()`. It changes to:

1. Compute `decontRadius = Math.max(0, edge) + feather`.
2. If `decontRadius > 0`: extract the three RGB channels from
   `origData` into separate `Uint8ClampedArray`s, run each through
   `ImageOps.decontaminateChannel(channel, baseAlpha, imgWidth, imgHeight, decontRadius)`,
   and use those as the RGB source for the composite loop.
3. If `decontRadius === 0`: use `origData` directly, byte-identical to
   today's behavior (pure erosion, or no edge/feather adjustment at all,
   needs no decontamination).
4. The alpha channel computation (`erodeDilate` → `featherAlpha` on
   `baseAlpha`) is completely unchanged.

## Data/behavior notes

- `baseAlpha` is the weight source in all cases (never the post-edge/feather
  alpha) — it represents "how confident was the original AI mask that this
  pixel is foreground," which is exactly what's needed to judge whether a
  pixel's color is safe to borrow from.
- Only affects the slider-driven render path. The brush (`stampCircle`) is
  untouched and keeps using raw `originalCtx` pixels for Restore.
- No new UI control — this is an automatic, always-on correction whenever
  Edge is grown or Feather is applied. No user-facing toggle, consistent
  with treating this as a correctness fix rather than a new feature knob.

## Performance

Adds roughly 3× the cost of today's feather pass when Edge>0 or Feather>0
(3 channels × 3 blur passes × 2 directions each, versus today's 1 channel).
Only triggered when the sliders are actually moved off their defaults, and
already covered by the existing ~80ms slider debounce — not expected to be
noticeable in practice.

## Testing / verification

- Pure-function test (plain Node, same pattern as the existing
  `imageOps.js` tests): a small synthetic grid with one opaque colored
  pixel adjacent to background-colored transparent pixels; confirm
  `decontaminateChannel` pulls the color near the boundary toward the
  foreground color rather than the background color, and confirm
  `radius === 0` is a true no-op passthrough.
- Browser-level regression (extends the existing edge/feather Playwright
  test): with Edge dilated on a photo with a distinct light background,
  confirm a newly-included boundary pixel's color is measurably closer to
  the neighboring foreground color than to the raw background color it
  would have had without decontamination.
