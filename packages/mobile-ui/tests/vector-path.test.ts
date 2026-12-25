import test from 'node:test'
import assert from 'node:assert/strict'
import table from '../tokens/marks.json'
import { fillSpans, flattenPath } from '../src/marks/vectorPath'

test('every layer of every mark is read and stays near its box', () => {
  for (const [name, mark] of Object.entries(table)) {
    const [x = 0, y = 0, width = 0, height = 0] = mark.box
    for (const layer of mark.layers) {
      const outlines = flattenPath(layer.d)
      assert.ok(outlines?.length, `${name} has a path that cannot be read`)
      for (const point of outlines.flatMap((outline) => outline.points)) {
        assert.ok(point.x >= x - width * 0.1 && point.x <= x + width * 1.1, `${name} x ${point.x}`)
        assert.ok(point.y >= y - height * 0.1 && point.y <= y + height * 1.1, `${name} y ${point.y}`)
      }
    }
  }
})

test('coordinates may run together and arc flags may be packed', () => {
  assert.deepEqual(flattenPath('M1 1h2v2H1zm10 0l.5.5')?.map((outline) => outline.closed), [true, false])
  const half = flattenPath('M0 0a5 5 0 0110 0')?.[0]?.points ?? []
  assert.ok(Math.abs(Math.min(...half.map((point) => point.y)) + 5) < 0.05)
  assert.equal(flattenPath('10 10'), null)
  assert.equal(flattenPath('M1'), null)
})

test('a hole stays empty when its outline runs the other way', () => {
  const spans = fillSpans(flattenPath('M0 0h6v6h-6zM2 2v2h2v-2z') ?? [], 6, 1)
  assert.deepEqual(spans.filter((span) => span.y === 3), [
    { x: 0, y: 3, width: 2 },
    { x: 4, y: 3, width: 2 },
  ])
})
