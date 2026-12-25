import test from 'node:test'
import assert from 'node:assert/strict'
import { contrastRatio, hexOfHsl, hslOfHex, normaliseHex } from '../src/inputs/color-math'

test('a hex colour is written one way and anything else is refused', () => {
  assert.equal(normaliseHex(' ABC '), '#aabbcc')
  assert.equal(normaliseHex('#2563EB'), '#2563eb')
  for (const text of ['', '#', '#12', '#12345', '#1234567', 'blue', '#gggggg']) {
    assert.equal(normaliseHex(text), null, text)
  }
})

test('a colour survives the trip through hue, saturation and lightness', () => {
  for (const hex of ['#000000', '#ffffff', '#808080', '#2563eb', '#eb9742', '#54b87a', '#d57578']) {
    assert.equal(hexOfHsl(hslOfHex(hex)), hex)
  }
})

test('contrast runs from one to twenty-one', () => {
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.001)
  assert.ok(Math.abs(contrastRatio('#2563eb', '#2563eb') - 1) < 0.001)
})
