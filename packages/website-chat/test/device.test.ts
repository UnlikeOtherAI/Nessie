import assert from 'node:assert/strict'
import test from 'node:test'
import { websiteChatDevice } from '../src/widget/device.js'

test('viewport groups cover every boundary, including fractional CSS widths', () => {
  for (const [width, expected] of [
    [320, 'mobile'], [767, 'mobile'], [767.5, 'mobile'],
    [768, 'tablet'], [1023, 'tablet'], [1023.5, 'tablet'],
    [1024, 'desktop'], [1920, 'desktop'],
  ] as const) assert.equal(websiteChatDevice(width), expected, `${width} CSS px`)
})
