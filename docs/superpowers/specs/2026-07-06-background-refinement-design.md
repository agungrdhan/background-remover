# Background removal refinement — design

## Purpose

The current app returns a single AI-generated cutout with no way to adjust
quality. This adds client-side refinement controls — edge grow/shrink,
feather, and manual brush touch-up — so users can fix imperfect AI masks
without leaving the browser.

## Scope

Frontend-only. No changes to `app.py` or the `/api/remove-background`
endpoint. All refinement logic lives in `static/index.html`'s JS.

## Architecture

Three pieces of pixel data live in memory once a result comes back:

1. **`originalCanvas`** — the untouched uploaded image, already loaded today
   for the "Original" preview panel.
2. **`baseAlpha`** — the alpha channel from rembg's output, captured once
   right after the fetch resolves, never mutated. This is the "ground
   truth" AI mask that sliders always recompute from.
3. **`displayCanvas`** — what's actually rendered and what gets downloaded.
   Replaces today's static `<img id="resultBox">` with a `<canvas>` so
   brush strokes can be drawn directly on it.

### Recompute pipeline (runs on slider change)

```
baseAlpha
  → edge grow/shrink   (separable min/max filter, radius = |slider value|;
                         negative = erode/shrink inward, positive = dilate/
                         grow outward)
  → feather             (separable box blur ×3 passes ≈ Gaussian blur,
                         radius = slider value)
  → composited into displayCanvas (original RGB + adjusted alpha)
```

Both filters are implemented as two 1D passes (horizontal then vertical)
rather than a naive 2D kernel, so they stay responsive on larger photos.
Slider input is debounced ~80ms while dragging so the pipeline isn't
re-run on every intermediate value.

### Brush layer

Painted directly onto `displayCanvas`, on top of the slider-computed
result:

- **Restore**: copies RGB from `originalCanvas` + sets alpha to 255 under
  the brush (brings back parts the AI removed).
- **Erase**: sets alpha to 0 under the brush (removes more).

Per product decision, sliders and brush edits are sequential, not
independently layered: touching a slider after painting recomputes
`displayCanvas` fresh from `baseAlpha`, discarding brush strokes. If any
strokes exist on the undo stack when a slider is touched, show a confirm
prompt before discarding them.

## UI

New "Refine" panel appears below the preview grid once a result exists:

```
Edge (shrink <-> grow)   [----o----]   0     range -20..20, default 0
Feather                  [--o------]   3     range 0..20,  default 0

Brush:  [ Erase ] [ Restore ]                mutually exclusive toggle
Size                     [---o-----]  30     range 5..150px

[Undo] [Redo]        [Reset all]
```

- Cursor shows a circle outline matching current brush size while
  hovering the canvas.
- **Reset all**: sliders back to 0, clears brush history, back to raw AI
  result.
- Existing **Download** button now exports `displayCanvas` pixel content
  instead of the raw fetch blob.

## Undo/redo

- One history entry per brush *stroke* (snapshot of `displayCanvas`
  ImageData taken on pointer-down, before the stroke is drawn) — not per
  pointer-move.
- Stack capped at 20 entries; oldest dropped once exceeded.
- Redo stack clears whenever a new stroke is made after an undo.
- Undo/Redo buttons disable themselves when their respective stack is
  empty.
- Sliders do not get undo entries — moving a slider back is its own
  undo.

## Edge cases

- Refine panel stays hidden until a result exists. Uploading a new image
  resets sliders, brush history, and hides the panel again (same as
  today's reset flow).
- Brush uses Pointer Events (not mouse-only), so touch/trackpad work
  without extra code.
- A stroke ends cleanly on pointer-up *or* pointer-leave, so dragging off
  the canvas edge doesn't leave the brush "stuck" active.
- Very large images (e.g. 4000px phone photos): no dual-resolution
  preview/export pipeline. Filters and undo snapshots run at native
  resolution. This may feel slower on very large images; accepted
  tradeoff rather than added complexity for now.

## Testing / verification

No automated frontend test suite exists in this project. Verification is
manual, in-browser: start the server, load `test_input.png`, and exercise
edge slider, feather slider, brush erase, brush restore, undo/redo,
reset-all, and final download — confirming the downloaded PNG reflects
the edits, not just the on-screen canvas.
