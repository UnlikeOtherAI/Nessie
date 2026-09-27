import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CONVERSATION_WINDOW_MIN,
  CONVERSATION_WINDOW_STEP,
  conversationWindowSize,
} from './conversation-window.js'

const startOf = (total: number): number => total - conversationWindowSize(total)

test('a short conversation is shown whole', () => {
  for (const total of [0, 1, 7, CONVERSATION_WINDOW_MIN]) {
    assert.equal(conversationWindowSize(total), total)
  }
})

test('the window never holds fewer than the minimum once the conversation is that long', () => {
  for (let total = CONVERSATION_WINDOW_MIN; total < 500; total += 1) {
    const size = conversationWindowSize(total)
    assert.ok(size >= CONVERSATION_WINDOW_MIN, `total ${total}`)
    assert.ok(size < CONVERSATION_WINDOW_MIN + CONVERSATION_WINDOW_STEP, `total ${total}`)
  }
})

test('the first message shown only ever moves a whole step at a time', () => {
  let previous = startOf(1)
  let advances = 0
  for (let total = 2; total < 500; total += 1) {
    const start = startOf(total)
    if (start !== previous) {
      assert.equal(start - previous, CONVERSATION_WINDOW_STEP, `total ${total}`)
      advances += 1
    }
    previous = start
  }
  assert.equal(advances, Math.floor((499 - CONVERSATION_WINDOW_MIN) / CONVERSATION_WINDOW_STEP))
})

test('between advances a later run opens with the earlier run\'s conversation', () => {
  // 41 and 47 messages: the same first message, six more at the end.
  assert.equal(startOf(41), startOf(47))
  assert.equal(conversationWindowSize(47) - conversationWindowSize(41), 6)
})

test('a count that is not a count shows nothing', () => {
  for (const total of [-3, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(conversationWindowSize(total), 0)
  }
})
