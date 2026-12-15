import assert from 'node:assert/strict'
import test from 'node:test'

import {
  placePopover,
  POPOVER_GAP,
  POPOVER_GUTTER,
  type PopoverPlacement,
  type PopoverAnchorRect,
} from '../src/lib/popover-placement.js'

/**
 * The pure half of D11 (docs/plans/2026-08-13-responsive-coherence.md): the six
 * popovers that used to clamp against `window.innerWidth` measured once now
 * share one clamp against the actual clipping box — the nearest scrolling or
 * overflow-clipped ancestor of the anchor, which inside the resizable shell is
 * narrower than the window. These pin that the panel always lands inside the
 * clipping rect, flips to the roomier side when the preferred one cannot hold
 * it, and tracks the anchor when the shell reflow moves it.
 */

const WINDOW: PopoverAnchorRect = { bottom: 800, left: 0, right: 1_000, top: 0 }
const PANEL = { height: 100, width: 200 }

const anchorAt = (left: number, top: number, width = 40, height = 24): PopoverAnchorRect => ({
  bottom: top + height,
  left,
  right: left + width,
  top,
})

const place = (
  anchor: PopoverAnchorRect,
  placement: PopoverPlacement = 'bottom-start',
  clip: PopoverAnchorRect = WINDOW,
  panel = PANEL,
) => placePopover({ anchor, bounds: clip, panel, placement })

test('an anchor with plenty of room places the panel below, left-aligned, with the gap', () => {
  const anchor = anchorAt(400, 300)
  const placed = place(anchor)
  assert.equal(placed.placement, 'bottom-start')
  assert.equal(placed.top, anchor.bottom + POPOVER_GAP)
  assert.equal(placed.left, anchor.left)
  assert.equal(placed.maxHeight, WINDOW.bottom - POPOVER_GUTTER - placed.top)
})

test('an -end placement aligns the panel to the anchor’s right edge', () => {
  const anchor = anchorAt(600, 100, 120)
  const placed = place(anchor, 'bottom-end')
  assert.equal(placed.left, anchor.right - PANEL.width)
})

test('a side placement sits beside the anchor, top-aligned with it', () => {
  const anchor = anchorAt(60, 300)
  const placed = place(anchor, 'right')
  assert.equal(placed.placement, 'right')
  assert.equal(placed.left, anchor.right + POPOVER_GAP)
  assert.equal(placed.top, anchor.top)
})

test('the panel flips above the anchor when below does not fit', () => {
  const anchor = anchorAt(400, 750)
  const placed = place(anchor)
  assert.equal(placed.placement, 'top-start')
  assert.equal(placed.top, anchor.top - POPOVER_GAP - PANEL.height)
})

test('a side placement flips across the anchor when its side does not fit', () => {
  // 200px panel cannot fit in the ~932px left of this anchor? It can — use a
  // wide panel so left is forced.
  const anchor = anchorAt(800, 300)
  const placed = place(anchor, 'right', WINDOW, { height: 100, width: 500 })
  assert.equal(placed.placement, 'left')
  assert.equal(placed.left, anchor.left - POPOVER_GAP - 500)
})

test('when neither side fits, the roomier side wins and the panel still clamps inside', () => {
  const anchor = anchorAt(400, 200)
  const panel = { height: 700, width: 200 }
  const placed = place(anchor, 'bottom-start', WINDOW, panel)
  // 560px below vs 184px above: below is the lesser evil even though a 700px
  // panel fits in neither.
  assert.equal(placed.placement, 'bottom-start')
  // And then it clamps, which is the half this used to assert away: parked at
  // `anchor.bottom + gap` a 700px panel would end at 932, 132px outside a box
  // that stops at 800. It is pulled up until its far edge keeps the gutter.
  assert.equal(placed.top, WINDOW.bottom - POPOVER_GUTTER - panel.height)
  assert.ok(placed.top < anchor.bottom + POPOVER_GAP)
  assert.equal(placed.top + panel.height, WINDOW.bottom - POPOVER_GUTTER)
})

test('the panel clamps inside a clipping box narrower than the window — the D11 case', () => {
  // A shell container clipped at [300, 700) inside a 1000px window.
  const clip: PopoverAnchorRect = { bottom: 800, left: 300, right: 700, top: 0 }
  // Anchor at the window's left edge, outside the container's left wall.
  const placed = place(anchorAt(60, 300), 'bottom-start', clip)
  assert.equal(placed.left, clip.left + POPOVER_GUTTER)
  // At its right wall: window clamping would have allowed up to 800px.
  const farRight = place(anchorAt(660, 300), 'bottom-start', clip)
  assert.equal(farRight.left, clip.right - POPOVER_GUTTER - PANEL.width)
  // maxHeight never lets the panel grow past the clipping box's far wall.
  assert.equal(placed.maxHeight, clip.bottom - POPOVER_GUTTER - placed.top)
})

test('the panel keeps the gutter from the top of the clipping box', () => {
  const clip: PopoverAnchorRect = { bottom: 300, left: 0, right: 400, top: 200 }
  const placed = place(anchorAt(100, 150), 'top-start', clip)
  assert.equal(placed.top, clip.top + POPOVER_GUTTER)
})

test('a clipping box narrower than the panel pins the panel to the near gutter', () => {
  const clip: PopoverAnchorRect = { bottom: 800, left: 100, right: 220, top: 0 }
  const placed = place(anchorAt(120, 300), 'bottom-start', clip)
  assert.equal(placed.left, clip.left + POPOVER_GUTTER)
})

test('the result follows the anchor: a reflowed anchor re-clamps against the same box', () => {
  const clip: PopoverAnchorRect = { bottom: 800, left: 0, right: 500, top: 0 }
  // Both anchors have room for the whole panel (the last column the box can
  // start it in is 292), so each result is the anchor's own edge — which is
  // what "follows the anchor" means.
  const before = place(anchorAt(200, 300), 'bottom-start', clip)
  // Sidebar opened: the anchor moved left, and the panel moves with it.
  const after = place(anchorAt(100, 300), 'bottom-start', clip)
  assert.equal(before.left, 200)
  assert.equal(after.left, 100)
  // Past that column the anchor keeps moving and the panel stops, held off the
  // far wall by the gutter. 300 is already past it: left-aligning there would
  // put the panel's right edge flush against the box.
  const atTheBoundary = place(anchorAt(300, 300), 'bottom-start', clip)
  assert.equal(atTheBoundary.left, clip.right - POPOVER_GUTTER - PANEL.width)
  const squeezed = place(anchorAt(450, 300), 'bottom-start', clip)
  assert.equal(squeezed.left, clip.right - POPOVER_GUTTER - PANEL.width)
})
