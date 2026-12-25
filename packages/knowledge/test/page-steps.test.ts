import assert from 'node:assert/strict'
import test from 'node:test'
import { stepsFrom } from '../src/page-steps.js'

/** Saves by content; the id says which save it was. */
const saves = (...contents: string[]) => contents.map((content, index) => ({ content, id: `${content}${index}`, note: `note ${content}` }))

test('undo goes to the save before, and says which change it takes back', () => {
  assert.deepEqual(stepsFrom(saves('a', 'b', 'c')), { undo: { note: 'note c', versionId: 'b1' }, redo: null })
  assert.deepEqual(stepsFrom(saves('a')), { undo: null, redo: null })
  assert.deepEqual(stepsFrom([]), { undo: null, redo: null })
})

test('going back is a save of older content, and moves along the same history', () => {
  assert.deepEqual(stepsFrom(saves('a', 'b', 'c', 'b')),
    { undo: { note: 'note b', versionId: 'a0' }, redo: { note: 'note c', versionId: 'c2' } })
  assert.deepEqual(stepsFrom(saves('a', 'b', 'c', 'b', 'a')), { undo: null, redo: { note: 'note b', versionId: 'b1' } })
  assert.deepEqual(stepsFrom(saves('a', 'b', 'c', 'b', 'a', 'b', 'c')), { undo: { note: 'note c', versionId: 'b1' }, redo: null })
})

test('a new change after going back gives up what could be made again', () => {
  assert.deepEqual(stepsFrom(saves('a', 'b', 'c', 'b', 'd')), { undo: { note: 'note d', versionId: 'b1' }, redo: null })
})

test('a save that changed nothing is no step', () => {
  assert.deepEqual(stepsFrom(saves('a', 'b', 'b')), { undo: { note: 'note b', versionId: 'a0' }, redo: null })
})
