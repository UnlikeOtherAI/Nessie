import assert from 'node:assert/strict'
import test from 'node:test'
import { typingChunks } from './typing-chunks'

test('a long transcript is typed in pieces that rejoin exactly, cut after spaces', () => {
  const text = Array.from({ length: 900 }, (_, i) => `word${i}`).join(' ')
  const chunks = typingChunks(text, 100)
  assert.equal(chunks.join(''), text)
  assert.ok(chunks.every((chunk) => chunk.length <= 100))
  assert.ok(chunks.slice(0, -1).every((chunk) => chunk.endsWith(' ')))
})
test('short text, empty text and one overlong word', () => {
  assert.deepEqual(typingChunks('hello', 10), ['hello'])
  assert.deepEqual(typingChunks('', 10), [])
  assert.deepEqual(typingChunks('abcdefghijkl', 5), ['abcde', 'fghij', 'kl'])
})
test('an emoji is never split between sends', () => {
  const chunks = typingChunks('abcd😀efg', 5)
  assert.deepEqual(chunks, ['abcd', '😀efg'])
})
