import assert from 'node:assert/strict'
import test from 'node:test'
import { elapsedLabel } from './dictation-elapsed'

test('elapsed recording time reads as minutes and seconds, then hours', () => {
  assert.equal(elapsedLabel(999), '0:00')
  assert.equal(elapsedLabel(65_000), '1:05')
  assert.equal(elapsedLabel(3_599_000), '59:59')
  assert.equal(elapsedLabel(3_600_000), '1:00:00')
})
