# Magnifier loupe + Preview/Edit modes — design

## Purpose

Users want to inspect cutout quality up close the moment a result appears,
without the refine controls in the way — and while brushing, they want to
see the original image's detail at the exact spot they're painting. This
adds a hover magnifier ("loupe") and splits the post-result UI into
Preview mode (inspect-first, default) and Edit mode (refine controls).

## Scope

Frontend-only:

- New module: `static/loupe.js` (self-contained loupe component).
- Modify: `static/app.js` (mode state, Edit/Done button wiring, loupe
  event wiring, gating existing brush handlers behind Edit mode).
- Modify: `static/index.html` (Edit button markup, loupe CSS).
- No changes to `app.py`, `static/imageOps.js`, or the refine pipeline
  itself (sliders, brush, undo/redo logic all unchanged — only when the
  brush handlers are *active* changes).

## Modes

State machine with two modes, tracked by a module-level `mode` variable in
`app.js` (`'preview' | 'edit'`).

**Preview mode** — entered automatically whenever a new result arrives
(`initResultFromBlob`), and when clicking Done in Edit mode:

- Refine panel hidden. Slider/brush/undo state is NOT reset when coming
  back from Edit mode — Done only hides the panel. (A new image upload
  still resets everything exactly as today.)
- An **Edit** button is visible in the existing actions row (next to
  Download).
- Hovering the original panel shows the loupe magnifying the original.
- Hovering the result canvas shows the loupe magnifying the current
  result (with any prior edits applied). Brush painting is inactive; the
  brush cursor circle is hidden in this mode.

**Edit mode** — entered by clicking Edit:

- Refine panel shown; the button label changes to **Done**.
- Brush painting active on the result canvas exactly as today (brush
  cursor circle, strokes, undo snapshots).
- Linked loupe: while the pointer is over the result canvas (hovering or
  mid-stroke), the loupe is positioned over the **original** panel at the
  mirrored image coordinates, following the cursor continuously, and
  magnifies the **original** image at that spot.
- Hovering the original panel directly shows its loupe on plain hover,
  as in Preview mode.
- No loupe on the result canvas itself in Edit mode (that surface is
  100% brush).

## Loupe component (`static/loupe.js`)

One reusable singleton. Creates (once, lazily, appended to `<body>`):

- A container `div` — the loupe frame: 200×200 px, rounded rectangle
  with `border-radius: 28px` plus `corner-shape: squircle` (progressive
  enhancement: real superellipse corners in browsers that support it,
  plain rounded rect elsewhere), 1px border using the app's `--border`
  color, drop shadow, `pointer-events: none`, high z-index.
- Inside it, a 200×200 `<canvas>` for the magnified content.
- A separate small square outline `div` (the "source marker") showing
  the sampled region at the cursor position, also `pointer-events: none`.

API (exposed as `window.Loupe`):

- `Loupe.show({ sourceCanvas, srcX, srcY, anchorEl, anchorX, anchorY, checkerboard })`
  — draws the magnified view and positions the loupe.
  - `sourceCanvas`: canvas to sample pixels from (`originalCanvas` or
    `resultCanvas`).
  - `srcX`/`srcY`: cursor position in source-canvas pixel coordinates
    (center of the sampled region).
  - `anchorEl` + `anchorX`/`anchorY`: the on-screen element and
    CSS-space point the marker/loupe should be positioned relative to
    (for the linked case, this is the original panel's displayed image,
    not the surface being hovered).
  - `checkerboard`: when true, a checkerboard pattern (matching the
    preview boxes' 20px pattern) is painted behind the zoomed content so
    transparency reads correctly.
- `Loupe.hide()` — hides frame and marker.

Rendering: fixed 3× zoom. Each `show()` call does one
`drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, 200, 200)` where
`sw = sh = 200/3 ≈ 67` source pixels centered on (`srcX`,`srcY`), clamped
to the source bounds. `imageSmoothingEnabled` left at default (smooth) —
this is a detail inspector, not a pixel-grid tool.

Positioning: the loupe frame sits offset beside the source marker
(down-right by default, matching the reference screenshot), flipping to
the opposite side and clamping when it would overflow the viewport.
Positioning uses `position: fixed` and `getBoundingClientRect()` of
`anchorEl`, same pattern as the existing `#brushCursor`.

## Wiring in `app.js`

- New module state: `let mode = 'preview'`.
- `initResultFromBlob`: sets `mode = 'preview'` and shows the Edit
  button. **Behavior change:** today this function ends by showing the
  refine panel (`refinePanel.style.display = 'block'`); with this
  feature it no longer does — the panel stays hidden until Edit is
  clicked.
- Edit/Done button click: toggles `mode`, shows/hides refine panel,
  swaps button label. Never resets slider/brush/undo state.
- Existing brush pointer handlers (`pointerdown`/`pointermove`/
  `pointerenter`/`pointerleave` on the result canvas) get a
  `mode === 'edit'` gate for painting and brush-cursor display. The same
  pointer events, in both modes, additionally drive the loupe:
  - Preview mode: pointermove over result canvas → `Loupe.show` sampling
    `resultCanvas` (checkerboard on), anchored to the result canvas.
  - Edit mode: pointermove over result canvas → `Loupe.show` sampling
    `originalCanvas` (checkerboard off), anchored to the **original
    panel's img element** at the mirrored position.
  - pointerleave (either mode) → `Loupe.hide()`.
- Original panel (`#originalImg`): new pointermove/pointerleave handlers
  (both modes) → `Loupe.show` sampling `originalCanvas`, anchored to the
  img itself. Coordinate mapping mirrors `pointerToCanvasCoords` but for
  the img's displayed rect vs `originalCanvas` dimensions.
- Reset flows (`resetBtn`, failed re-upload catch block): also
  `Loupe.hide()` and return to `mode = 'preview'` with the Edit button
  hidden until a new result exists.

## Markup/CSS (`index.html`)

- Edit button: `<button class="secondary" id="editBtn" style="display:none;">Edit</button>`
  in the existing `.actions` row, hidden until a result exists.
- Loupe CSS: frame (squircle, border, shadow), marker (1px outline
  square). `corner-shape: squircle` declared after `border-radius` so
  unsupporting browsers ignore it.
- Script tag for `loupe.js` before `app.js`.

## Edge cases

- Touch devices: loupe is pointer-hover driven; on touch, pointermove
  during a brush stroke still updates the linked loupe (harmless), and
  Preview-mode touch just shows the loupe while dragging. No special
  handling.
- Cursor near image edges: sample rect clamps to source bounds (the
  magnified view shows the edge; the view's center may offset near
  borders rather than showing out-of-bounds pixels).
- Loupe never captures pointer events (`pointer-events: none`
  throughout), so it can't interfere with brushing even when overlapping.
- Multiple uploads: loupe is a body-level singleton; nothing to re-bind
  per upload except the handlers `initResultFromBlob` already re-attaches
  for the fresh result canvas.

## Testing / verification

Playwright checks in the existing `.verify/` harness:

- After upload: Edit button visible, refine panel hidden (Preview mode
  default).
- Preview mode: dispatching pointermove over the result canvas makes the
  loupe frame visible, and its canvas contains the expected magnified
  pixel (sample a known coordinate, compare against `resultCanvas` pixel
  at the source point).
- Edit: clicking Edit shows the refine panel, button reads Done; a brush
  stroke still works (existing brush test logic re-used).
- Edit-mode linked loupe: pointermove over the result canvas positions
  the loupe within/beside the original panel's rect, and its content
  samples `originalCanvas` (not `resultCanvas`).
- Done: panel hides, mode returns to Preview, prior brush stroke's undo
  stack still intact (undo button still enabled).
- Full existing regression sweep still passes (brush/undo/slider tests
  gain an Edit-button click before exercising the panel — the minimal
  test updates needed for the new gating are part of this feature's
  work).
