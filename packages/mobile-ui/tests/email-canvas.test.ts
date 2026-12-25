import test from 'node:test'
import assert from 'node:assert/strict'
import { emailRowSpaces, emailScale, emailWords } from '../src/screens/emailCanvas'
import { emailSample } from '../src/gallery/emailSample'

test('an email is drawn smaller to fit and never larger', () => {
  assert.equal(emailScale(324, 648), 0.5)
  assert.equal(emailScale(900, 648), 1)
  assert.equal(emailScale(0, 648), 1)
})

test('a wide block meets its neighbours and the card', () => {
  assert.deepEqual(emailRowSpaces([false, false, true, false], 32, 16), [
    { top: 32, bottom: 0, side: 32 }, { top: 16, bottom: 32, side: 32 }, { top: 0, bottom: 0, side: 0 },
    { top: 32, bottom: 32, side: 32 },
  ])
  assert.deepEqual(emailRowSpaces([], 32, 16), [])
})

test('a block is told apart by its first words', () => {
  assert.equal(emailWords(emailSample.blocks[1]!), 'The spring list is open')
})
