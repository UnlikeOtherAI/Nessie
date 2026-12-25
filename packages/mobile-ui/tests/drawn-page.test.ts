import test from 'node:test'
import assert from 'node:assert/strict'
import { drawnValue, drawnWords } from '../src/containers/drawnPage'
import { drawnStyleLength, drawnTextStyle, drawnViewStyle, readDrawnDocument } from '../src/containers/drawnStyle'

test('lengths go by the space around them', () => {
  assert.equal(drawnValue({ part: 0.5, plus: -8 }, 200), 92)
  assert.equal(drawnValue({ part: 0.5 }), undefined)
  assert.equal(drawnValue({ least: [{ part: 1 }, 320] }, 200), 200)
  assert.equal(drawnValue({ most: [{ part: 1 }, 320] }), 320)
  assert.equal(drawnStyleLength({ part: 0.25 }), '25%')
  assert.equal(drawnStyleLength(null), undefined)
})

test('a box becomes a view of the same shape', () => {
  const style = drawnViewStyle({
    layout: 'row', justify: 'between', align: 'center', gaps: [4, 8], margin: [0, null, 0, null],
    edges: [null, null, { width: 1, color: '#dddddd' }, null],
  })
  assert.equal(style.flexDirection, 'row')
  assert.equal(style.justifyContent, 'space-between')
  assert.equal(style.marginLeft, 'auto')
  assert.equal(style.borderBottomWidth, 1)
  assert.equal('borderTopWidth' in style, false)
  assert.equal(drawnViewStyle({ span: 2 }, { layout: 'grid', tracks: [{ share: 1 }, { share: 1 }, { share: 1 }, { share: 1 }] })
    .width, '50%')
})

test('words keep their look', () => {
  const look = drawnTextStyle({ text: 'a', size: 12, color: '#111111', weight: 650, underline: true, strike: true }, 18)
  assert.equal(look.fontWeight, '700')
  assert.equal(look.textDecorationLine, 'underline line-through')
  assert.equal(look.lineHeight, 18)
})

test('a silent box says nothing and a label speaks for what it holds', () => {
  const run = { text: ' Pay now ', size: 12, color: '#111111' }
  assert.equal(drawnWords({ layout: 'row', children: [{ runs: [run] }, { silent: true, runs: [run] }] }), 'Pay now')
  assert.equal(drawnWords({ label: 'Total', runs: [run] }), 'Total')
})

test('anything else is no page', () => {
  assert.equal(readDrawnDocument('[]'), null)
  assert.equal(readDrawnDocument('{"width":1}'), null)
  assert.equal(readDrawnDocument('{'), null)
  assert.deepEqual(readDrawnDocument('{"root":{}}'), { root: {} })
})
