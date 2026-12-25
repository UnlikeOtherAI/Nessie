import assert from 'node:assert/strict'
import test from 'node:test'
import {
  mediaFraction, mediaPosition, mediaPositionAt, mediaSpeedText, mediaStep, mediaTime,
} from '../src/containers/mediaRules'

test('clocks grow with the recording', () => {
  assert.deepEqual([0, 7.9, 725, 3723, -3, Number.NaN].map(mediaTime),
    ['0:00', '0:07', '12:05', '1:02:03', '0:00', '0:00'])
})

test('positions stay inside the recording', () => {
  assert.equal(mediaPosition(-1, 60), 0)
  assert.equal(mediaPosition(75, 60), 60)
  assert.equal(mediaPosition(5, Infinity), 0)
  assert.equal(mediaFraction(15, 60), 0.25)
  assert.equal(mediaFraction(15, 0), 0)
  assert.equal(mediaPositionAt(50, 200, 60), 15)
  assert.equal(mediaPositionAt(50, 0, 60), 0)
})

test('steps grow with the recording and speeds read in the language', () => {
  assert.equal(mediaStep(40), 5)
  assert.equal(mediaStep(1200), 60)
  assert.equal(mediaSpeedText(1.25, 'cs'), '1,25×')
})
