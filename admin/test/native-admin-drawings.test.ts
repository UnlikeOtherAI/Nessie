import assert from 'node:assert/strict'
import test from 'node:test'
import type { NativeShellInfo } from '../src/lib/native-shell'
import { appDrawsPictures, paletteDrawing, swatch } from '../src/pages/admin/native-admin/drawings'

const inShell = (shell: NativeShellInfo | undefined, run: () => void) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __nessieNativeShell: shell } })
  try { run() } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('a palette is the rail, the page, two lines of text and an accent', () => {
  const drawing = paletteDrawing(['#111111', '#222222', '#333333', '#444444'])
  assert.deepEqual(drawing?.layers.map(layer => 'fill' in layer && [layer.fill, layer.x, layer.y]), [
    ['#111111', 0, 0], ['#444444', 20, 0], ['#333333', 26, 18], ['#333333', 26, 26], ['#222222', 26, 36],
  ])
})

test('a palette without its other colours is all the rail, and without a rail there is none', () => {
  const fills = paletteDrawing(['#111111'])?.layers.map(layer => 'fill' in layer && layer.fill)
  assert.deepEqual(fills, Array<string>(5).fill('#111111'))
  assert.equal(paletteDrawing([undefined, '#222222']), undefined)
  assert.equal(paletteDrawing(undefined), undefined)
})

test('only an app that says it paints gets the instructions', () => {
  inShell({ drawsPictures: true }, () => {
    assert.equal(appDrawsPictures(), true)
    assert.deepEqual(swatch(['#111111']), { avatar: true, drawing: paletteDrawing(['#111111']) })
    assert.deepEqual(swatch([undefined]), {})
  })
  inShell({ platform: 'ios' }, () => assert.equal(appDrawsPictures(), false))
  inShell(undefined, () => assert.equal(appDrawsPictures(), false))
})
