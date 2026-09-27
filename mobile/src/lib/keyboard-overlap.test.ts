import assert from 'node:assert/strict'
import test from 'node:test'
import type { KeyboardMetrics } from 'react-native'
import { keyboardOverlapHeight } from './keyboard-overlap'

const ipad = { width: 1590, height: 1192 }
const docked: KeyboardMetrics = { screenX: 0, screenY: 772, width: 1590, height: 420 }
const floating: KeyboardMetrics = { screenX: 1230, screenY: 242, width: 335, height: 350 }

test('a docked keyboard overlaps the window by the distance to its top edge', () => {
  assert.equal(keyboardOverlapHeight(ipad, docked), 420)
  assert.equal(keyboardOverlapHeight(
    { width: 402, height: 874 },
    { screenX: 0, screenY: 538.4, width: 402, height: 335.6 },
  ), 336)
})

test('the first floating-keyboard frame keeps the whole iPad page visible', () => {
  // Device repro: the WebView ended at this floating keyboard's top, exposing
  // ~950pt of native blue background. A later show sometimes reported y=1192.
  assert.equal(keyboardOverlapHeight(ipad, floating), 0)
  assert.equal(keyboardOverlapHeight(ipad, { ...floating, screenY: ipad.height }), 0)
})

test('moving a floating keyboard to the bottom still does not reserve a full-width band', () => {
  assert.equal(keyboardOverlapHeight(ipad, { ...floating, screenY: 842 }), 0)
})

test('a full-width undocked keyboard does not shorten the page at its top edge', () => {
  assert.equal(keyboardOverlapHeight(ipad, { ...docked, screenY: 400 }), 0)
})

test('docking, undocking, hiding and first focusing again never retains a stale overlap', () => {
  const frames = [floating, docked, floating, { ...docked, screenY: 1192 }, floating, docked]
  assert.deepEqual(frames.map((frame) => keyboardOverlapHeight(ipad, frame)), [0, 420, 0, 0, 0, 420])
})

test('Split View uses the window intersection of the wider, converted keyboard rectangle', () => {
  assert.equal(keyboardOverlapHeight(
    { width: 600, height: 900 },
    { screenX: -800, screenY: 680, width: 1590, height: 420 },
  ), 220)
})

test('a keyboard beside a Stage Manager window does not change its frame', () => {
  assert.equal(keyboardOverlapHeight(
    { width: 600, height: 900 },
    { ...docked, screenX: 700, screenY: 680 },
  ), 0)
})

test('fractional docking bounds do not lose the inset through point rounding', () => {
  assert.equal(keyboardOverlapHeight(ipad, { ...docked, screenX: 0.25, width: 1589.5, height: 419.75 }), 420)
})

test('a keyboard at or below the window bottom does not overlap', () => {
  assert.equal(keyboardOverlapHeight(ipad, { ...docked, screenY: 1192 }), 0)
  assert.equal(keyboardOverlapHeight(ipad, { ...docked, screenY: 1400 }), 0)
})

test('a malformed keyboard event never moves the frame', () => {
  assert.equal(keyboardOverlapHeight(ipad, { ...docked, screenY: Number.NaN }), 0)
  assert.equal(keyboardOverlapHeight(ipad, { ...docked, width: 0 }), 0)
  assert.equal(keyboardOverlapHeight({ width: 1590, height: Number.POSITIVE_INFINITY }, docked), 0)
  assert.equal(keyboardOverlapHeight({ width: 0, height: 1192 }, docked), 0)
})
