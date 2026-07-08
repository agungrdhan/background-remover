# Always-on edge decontamination — design

## Purpose

Dark subjects on lighter backgrounds come out of the AI with a faint light
"glow" hugging their edges: the mask's semi-transparent transition band has
RGB that is physically a blend of subject and original background color.
The existing color decontamination (built for the Edge/Feather halo fix)
already cures this — but it only activates when the Edge or Feather slider
is moved. This change makes it always active, so the default, untouched
result ships with a decontaminated fringe.

## Scope

Frontend-only, one function:

- Modify `renderResult()` in `static/app.js`.
- No changes to `static/imageOps.js` (`decontaminateChannel` is reused
  as-is), `static/loupe.js`, `app.py`, or any UI.

## The change

`renderResult()` currently computes:

```javascript
const decontRadius = Math.max(0, edge) + feather;
```

It becomes:

```javascript
const decontRadius = BASE_DECONT_RADIUS + Math.max(0, edge) + feather;
```

with a new module-level constant in `static/app.js`:

```javascript
const BASE_DECONT_RADIUS = 4;
```

Everything else in the pipeline is already in place and unchanged:

- `decontaminateChannel(channel, baseAlpha, w, h, decontRadius)` runs per
  R/G/B channel (now always, since `decontRadius >= 4`).
- The per-pixel confidence blend
  (`rawWeight = baseAlpha[i] / 255; out = rawWeight * raw + (1 - rawWeight) * decont`)
  confines the visible effect to the semi-transparent band: deep-interior
  pixels (`baseAlpha === 255`) still render the exact raw color; fully
  transparent pixels are invisible; only fringe pixels get re-estimated
  color.
- The `decontRadius > 0` / `else` branch structure in the compositing loop
  stays as-is. The `else` branch becomes unreachable while
  `BASE_DECONT_RADIUS > 0`; it is retained deliberately as the natural
  fallback if the constant is ever tuned to 0.

## Why radius 4

The mask's native alpha transition band measures ≥2px for u2netp and a few
px for BiRefNet (wider on hair). Radius 4 gives the color-borrowing window
enough reach across the band with margin. The blend weight — not the
radius — is what limits where the effect is visible, so the radius does
not need to be exact; it needs to be "at least the band width."

## Superseded guarantee

The color-decontamination spec
(`2026-07-07-color-decontamination-design.md`) required RGB output to be
byte-identical to raw at default slider positions. This change deliberately
supersedes that: the default result is now the decontaminated result.
Alpha is untouched at defaults (`erodeDilate`/`featherAlpha` still no-op at
0), so mask-shape behavior and alpha-based tests are unaffected.

## Performance

The decontamination pass (6 channel-blur pipelines at radius ≥4) now also
runs on the initial render — roughly a second of JS for large photos,
arriving immediately after a multi-second model inference, so not a
noticeable regression. Slider drags are unchanged (already debounced,
already ran decontamination).

## Testing / verification

- New Playwright test: upload `test_input.png`, touch nothing, find a
  semi-transparent native-edge pixel (alpha in 40..215) near a
  confident-foreground pixel (`baseAlpha > 220`) whose color measurably
  differs from the fringe pixel's raw original color, and assert the
  rendered RGB at the fringe pixel is strictly closer (Euclidean RGB
  distance) to that foreground color than the raw original color is —
  i.e. the fringe was pulled toward the subject, the glow removed, at
  default slider positions. Fail loudly if no suitable fringe pixel
  exists.
- Existing 13-script suite must stay green. Built-in guards that this
  change doesn't soften the subject: `verify-decontaminate-interior.js`
  (deep-interior pixel exact) and `verify-task7.js` (opaque pixel
  byte-exact through download). Tests that only read alpha are unaffected
  by design.
