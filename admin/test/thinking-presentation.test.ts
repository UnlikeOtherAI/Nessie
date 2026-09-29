import assert from 'node:assert/strict'
import test from 'node:test'
import { toThinkingBlocks } from '../src/facades/threads/thinking.js'

test('legacy tool arguments become a readable action with the screenshot link intact', () => {
  const attachments = [{ id: 'screenshot' }] as never
  const blocks = toThinkingBlocks([{
    id: '1', kind: 'tool', content: 'message_search: {"query":"private content","channelId":"uuid"}', attachments,
  }])
  assert.equal(blocks[0]?.text, 'Using message search.')
  assert.equal(blocks[0]?.attachments, attachments)
})

test('reasoning hides complete and partially streamed JSON and keeps surrounding prose', () => {
  for (const chunks of [
    ['Looking through earlier messages.\n{"query":', '"jokes"}\nChecking for repeats.'],
    ['Looking through earlier messages.\n```json\n{"query":"jokes"}\n```\nChecking for repeats.'],
  ]) {
    const entries = chunks.map((content, index) => ({ id: String(index), kind: 'reasoning' as const, content }))
    assert.doesNotMatch(toThinkingBlocks(entries.slice(0, 1))[0]?.text ?? '', /query|jokes|\{|```/)
    assert.equal(toThinkingBlocks(entries)[0]?.text,
      'Looking through earlier messages.\n\nChecking for repeats.')
  }
})

test('ordinary prose, human progress and links stay readable', () => {
  assert.deepEqual(toThinkingBlocks([
    { kind: 'reasoning', content: 'I am checking [the page](https://example.com).' },
    { kind: 'tool', content: 'Using Message Search.' },
  ]).map((block) => block.text), [
    'I am checking [the page](https://example.com).', 'Using Message Search.',
  ])
})

test('a connected app\'s step and a tool catalog step render as the worker wrote them', () => {
  const lines = [
    'Looking through tools.',
    'Opening DeepCRM tools.',
    'Loading DeepCRM tools.',
    'Using DeepCRM: Create record.',
    'Using DeepCRM: record get.',
    'Using Linear: Create issue.',
    'Putting tools away.',
  ]
  const entries = lines.map((content, index) => ({ id: String(index), kind: 'tool' as const, content }))
  assert.deepEqual(toThinkingBlocks(entries).map((block) => block.text), lines)
})
