import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isLargeLandscapeWindow,
  isLandscape,
  LARGE_DISPLAY_MIN_SHORT_EDGE_DP,
  supportsLargeDisplayRotation,
} from './phone-orientation'

test('slab phones and foldable outer displays stay portrait regardless of long edge', () => {
  for (const dimensions of [
    { height: 956, width: 440 }, // Max-class iPhone
    { height: 1_000, width: 550 }, // large Android phone
    { height: 900, width: 400 }, // foldable cover display
  ]) {
    assert.equal(supportsLargeDisplayRotation({ ...dimensions, isPad: false }), false)
  }
})

test('tablet and unfolded inner displays can rotate, including at the short-edge boundary', () => {
  assert.equal(supportsLargeDisplayRotation({
    height: 1_024, isPad: true, width: 768,
  }), true)
  assert.equal(supportsLargeDisplayRotation({
    height: 880, isPad: false, width: 720,
  }), true)
  assert.equal(supportsLargeDisplayRotation({
    height: 1_000, isPad: false, width: LARGE_DISPLAY_MIN_SHORT_EDGE_DP,
  }), true)
  assert.equal(supportsLargeDisplayRotation({
    height: 1_000, isPad: false, width: LARGE_DISPLAY_MIN_SHORT_EDGE_DP - 1,
  }), false)
})

test('landscape is strictly wider than it is tall', () => {
  assert.equal(isLandscape({ height: 430, width: 956 }), true)
  assert.equal(isLandscape({ height: 956, width: 440 }), false)
})

test('split phone chrome needs a large landscape window', () => {
  assert.equal(isLargeLandscapeWindow({ height: 669, width: 951 }), true)
  assert.equal(isLargeLandscapeWindow({ height: 951, width: 669 }), false)
  assert.equal(isLargeLandscapeWindow({ height: 466, width: 678 }), false)
  assert.equal(isLargeLandscapeWindow({ height: 669, width: 475 }), false)
})
