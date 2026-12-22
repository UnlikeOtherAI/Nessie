import test from 'node:test'
import assert from 'node:assert/strict'
import { acceptsDrop, fit, scaled, world, screen, defaultCamera } from '../src/screens/workflowViewport'

test('a connection can end on the outside of the input dot or inside the card', () => {
  const box = { x: -50, y: 40, width: 208, height: 56 }
  const inlet = { x: box.x, y: 68 }
  assert.ok(acceptsDrop(box, inlet, { x: -52, y: 68 }, 44))
  assert.ok(acceptsDrop(box, inlet, { x: 0, y: 68 }, 44))
  assert.ok(!acceptsDrop(box, inlet, { x: -94, y: 68 }, 44))
})

test('pinch around the same point, including at each zoom limit', () => {
  const camera = { zoom: 0.5, offset: { x: 14, y: 23 } }
  const pivot = { x: 28, y: 36 }
  assert.deepEqual(world(camera, pivot), { x: 28, y: 26 })
  assert.equal(scaled(camera, 4, pivot).zoom, 2)
  assert.equal(scaled(camera, 0, pivot).zoom, 0.2)
  assert.deepEqual(screen(scaled(camera, 1, pivot), world(camera, pivot)), pivot)
})

test('fit includes branch rows and negative positions, and starts empty workflows at 100%', () => {
  const boxes = [{ x: -304, y: -80, width: 208, height: 108 }]
  assert.deepEqual(fit([], 400, 300, 48), defaultCamera)
  const camera = fit(boxes, 400, 300, 48)
  assert.deepEqual(screen(camera, { x: -200, y: -26 }), { x: 200, y: 150 })
  assert.equal(fit(boxes, 80, 60, 48).zoom, 0.2)
})
