import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readVectorDrawing, vectorMatrix, vectorPath, vectorStrips, type VectorOutline,
} from '../src/containers/vectorDrawing'

const read = (inside: string) => readVectorDrawing(`<svg viewBox="0 0 100 50">${inside}</svg>`)

test('paths read lines and curves, relative and not', () => {
  const { lines, complete } = vectorPath('M10 10h20v20l-20,0z')
  assert.equal(complete, true)
  assert.deepEqual(lines, [[{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 30 }, { x: 10, y: 30 }, { x: 10, y: 10 }]])
  assert.deepEqual(vectorPath('M0 0Q5 10 10 0T20 0').lines[0]?.at(-1), { x: 20, y: 0 })
  assert.equal(vectorPath('L1 1').complete, false)
  assert.equal(vectorPath('M0 0A5 5 0 0 1 10 0').complete, false)
})

test('transforms apply from the inside out', () => {
  assert.deepEqual(vectorMatrix('translate(10 20) scale(2)'), [2, 0, 0, 2, 10, 20])
})

test('a group hands its look and place down', () => {
  const drawing = read('<g fill="red" transform="translate(5,5)"><rect width="10" height="10"/></g>')
  const shape = drawing?.items[0] as VectorOutline
  assert.equal(shape.fill, 'red')
  assert.deepEqual(shape.lines[0]?.[0], { x: 5, y: 5 })
  assert.equal(drawing?.complete, true)
})

test('words are gathered and a hidden part is not drawn', () => {
  const drawing = read('<title>Plan</title><defs><rect width="1" height="1"/></defs>'
    + '<text x="5" y="9">Hello <tspan>you</tspan></text>')
  assert.equal(drawing?.title, 'Plan')
  assert.deepEqual(drawing?.items.map(item => item.kind === 'label' ? item.text : ''), ['Hello you'])
})

test('what plain views cannot draw is said', () => {
  assert.equal(read('<rect width="5" height="5" fill="url(#a)"/>')?.complete, false)
  assert.equal(readVectorDrawing('<html></html>'), undefined)
})

test('a square is one strip, and a hole stays open', () => {
  const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 0, y: 0 }]
  assert.deepEqual(vectorStrips([square], 1), [{ x: 0, y: 0, width: 10, height: 10 }])
  const hole = [{ x: 3, y: 3 }, { x: 3, y: 7 }, { x: 7, y: 7 }, { x: 7, y: 3 }, { x: 3, y: 3 }]
  assert.equal(vectorStrips([square, hole], 1).filter(strip => strip.y === 3).length, 2)
})
