import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
} from '../src/lib/workflow-designer/constants'
import {
  clampZoom,
  fitViewport,
  IDENTITY_VIEWPORT,
  insertionPoint,
  MAX_ZOOM,
  MIN_ZOOM,
  panToShowNode,
  panViewport,
  resetViewportZoom,
  screenToWorld,
  wheelZoomFactor,
  worldToScreen,
  ZOOM_STEP,
  zoomViewportAt,
  zoomViewportBy,
} from '../src/lib/workflow-designer/viewport'
import type { WorkflowCanvasNode } from '../src/lib/workflow-designer/types'

// The canvas viewport (docs/standards/workflow-designer.md → "The canvas
// moves, the steps do not"): panning and zooming change where the world is
// drawn and never a step's own coordinates, zoom stays inside its limits,
// zooming keeps the point under the pointer still, and fitting shows every
// step without ever enlarging a small workflow.

const node = (id: string, x: number, y: number): WorkflowCanvasNode => ({
  config: {},
  id,
  label: id,
  sourceId: id,
  type: 'tool',
  x,
  y,
})

const size = { height: 600, width: 1000 }

test('zoom is clamped at both ends', () => {
  assert.equal(clampZoom(0.01), MIN_ZOOM)
  assert.equal(clampZoom(50), MAX_ZOOM)
  assert.equal(clampZoom(1), 1)
  assert.equal(zoomViewportBy(IDENTITY_VIEWPORT, 100, size).zoom, MAX_ZOOM)
  assert.equal(zoomViewportBy(IDENTITY_VIEWPORT, 0.001, size).zoom, MIN_ZOOM)
})

test('screen and world coordinates invert each other', () => {
  const viewport = { x: 120, y: -40, zoom: 1.5 }
  const world = { x: 300, y: 200 }
  const screen = worldToScreen(viewport, world)
  assert.deepEqual(screen, { x: 570, y: 260 })
  assert.deepEqual(screenToWorld(viewport, screen), world)
})

test('panning moves the viewport and nothing else', () => {
  const viewport = { x: 10, y: 20, zoom: 0.5 }
  assert.deepEqual(panViewport(viewport, -30, 15), { x: -20, y: 35, zoom: 0.5 })
})

test('zooming around a pivot keeps the world point under it still', () => {
  const viewport = { x: 50, y: 80, zoom: 1 }
  const pivot = { x: 400, y: 300 }
  const before = screenToWorld(viewport, pivot)
  const zoomed = zoomViewportAt(viewport, 2, pivot)
  assert.equal(zoomed.zoom, 2)
  const after = screenToWorld(zoomed, pivot)
  assert.ok(Math.abs(after.x - before.x) < 1e-9)
  assert.ok(Math.abs(after.y - before.y) < 1e-9)
  // Clamped the same way, around the same pivot.
  assert.equal(zoomViewportAt(viewport, 9, pivot).zoom, MAX_ZOOM)
})

test('a wheel notch is one zoom step; a trackpad nudge is a fraction of it', () => {
  assert.ok(Math.abs(wheelZoomFactor(-100) - ZOOM_STEP) < 1e-9)
  assert.ok(Math.abs(wheelZoomFactor(100) - 1 / ZOOM_STEP) < 1e-9)
  const nudge = wheelZoomFactor(-5)
  assert.ok(nudge > 1 && nudge < 1.02)
})

test('fit shows every step, centred, and never enlarges a small workflow', () => {
  // Two steps that fit at 1:1 — fit centres them and stays at 1.
  const small = fitViewport([node('a', 0, 0), node('b', 400, 0)], size)
  assert.equal(small.zoom, 1)
  const width = 400 + CANVAS_NODE_WIDTH
  assert.equal(small.x, (size.width - width) / 2)
  assert.equal(small.y, (size.height - CANVAS_NODE_HEIGHT) / 2)

  // A chain 2,000 world units wide must shrink to fit, with padding kept.
  const wide = fitViewport([node('a', 0, 0), node('b', 2000 - CANVAS_NODE_WIDTH, 0)], size)
  assert.ok(wide.zoom < 1)
  const left = worldToScreen(wide, { x: 0, y: 0 }).x
  const right = worldToScreen(wide, { x: 2000, y: 0 }).x
  assert.ok(left >= 48 - 1e-9)
  assert.ok(right <= size.width - 48 + 1e-9)

  // Negative coordinates are fine: the trigger left of the first step.
  const shifted = fitViewport([node('t', -500, -200), node('a', 0, 0)], size)
  const topLeft = worldToScreen(shifted, { x: -500, y: -200 })
  assert.ok(topLeft.x >= 0 && topLeft.y >= 0)

  // Nothing to fit: the identity viewport.
  assert.deepEqual(fitViewport([], size), IDENTITY_VIEWPORT)
})

test('fit never goes below the minimum zoom, and then starts at the beginning', () => {
  const huge = fitViewport([node('a', 300, 0), node('b', 100_000, 0)], size)
  assert.equal(huge.zoom, MIN_ZOOM)
  // The left end — where the trigger is — sits at the padding, not off screen.
  assert.equal(worldToScreen(huge, { x: 300, y: 0 }).x, 48)
})

test('selecting a step pans the least that brings it into view', () => {
  const viewport = { x: 0, y: 0, zoom: 1 }
  // Already inside: unchanged, the same object.
  const inside = node('a', 100, 100)
  assert.equal(panToShowNode(viewport, inside, size), viewport)
  // Hidden under a panel that took the right 336 px: pan left by the overlap plus padding.
  const narrow = { height: 600, width: 664 }
  const covered = node('b', 600, 100)
  const shown = panToShowNode(viewport, covered, narrow)
  assert.equal(shown.x, 664 - 24 - (600 + CANVAS_NODE_WIDTH))
  assert.equal(shown.y, 0)
  // Above the top edge: pan down.
  const above = node('c', 100, -200)
  assert.equal(panToShowNode(viewport, above, size).y, 224)
})

test('reset returns to 1:1 around the middle of the canvas', () => {
  const viewport = { x: -300, y: 100, zoom: 0.4 }
  const centerBefore = screenToWorld(viewport, { x: 500, y: 300 })
  const reset = resetViewportZoom(viewport, size)
  assert.equal(reset.zoom, 1)
  const centerAfter = screenToWorld(reset, { x: 500, y: 300 })
  assert.ok(Math.abs(centerAfter.x - centerBefore.x) < 1e-9)
  assert.ok(Math.abs(centerAfter.y - centerBefore.y) < 1e-9)
})

test('a new step lands in the middle of the view, stepped by the offset', () => {
  const viewport = { x: -200, y: -100, zoom: 0.5 }
  const point = insertionPoint(viewport, size, 0)
  const center = screenToWorld(viewport, { x: 500, y: 300 })
  assert.equal(point.x, Math.round(center.x - CANVAS_NODE_WIDTH / 2))
  assert.equal(point.y, Math.round(center.y - CANVAS_NODE_HEIGHT / 2))
  const stepped = insertionPoint(viewport, size, 28)
  assert.equal(stepped.x - point.x, 28)
  assert.equal(stepped.y - point.y, 28)
})
