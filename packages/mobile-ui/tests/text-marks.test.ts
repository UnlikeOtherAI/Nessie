import assert from 'node:assert/strict'
import test from 'node:test'
import { markedPieces, textTarget } from '../src/inputs/text-marks'

const runs = [{ text: 'Ask ' }, { text: 'Ana', target: 'page:1' }, { text: ' today' }]
const marks = [
  { id: 'wide', start: 0, end: 13, label: 'View note' }, { id: 'last', start: 8, end: 10, label: 'View note' },
]

test('a tap opens the link or the mark under it', () => {
  assert.deepEqual(textTarget(0, runs, marks), { id: 'wide', isMark: true })
  assert.deepEqual(textTarget(4, runs, marks), { id: 'page:1', isMark: false })
  assert.deepEqual(textTarget(9, runs, marks), { id: 'last', isMark: true })
  assert.equal(textTarget(9, runs, []), undefined)
})

test('runs are cut where a mark starts or ends', () => {
  assert.deepEqual(markedPieces(runs, [marks[1]!]).map(({ run, mark }) => [run.text, mark?.id]),
    [['Ask ', undefined], ['Ana', undefined], [' ', undefined], ['to', 'last'], ['day', undefined]])
})
