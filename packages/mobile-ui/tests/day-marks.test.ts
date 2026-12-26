import assert from 'node:assert/strict'
import test from 'node:test'
import { shownDayMarks } from '../src/lists/dayMarks'

test('a day shows three of what is on it and says how many more there are', () => {
  const marks = ['One', 'Two', 'Three', 'Four', 'Five'].map((label) => ({ label }))
  assert.deepEqual(shownDayMarks(marks), { shown: marks.slice(0, 3), more: 2 })
  assert.deepEqual(shownDayMarks(marks.slice(0, 3)).more, 0)
  assert.deepEqual(shownDayMarks([]), { shown: [], more: 0 })
})
