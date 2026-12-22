import assert from 'node:assert/strict'
import { test } from 'node:test'

import { readCardPostInput } from '../agent-card-post-input.js'

const question = (over: Record<string, unknown> = {}) => ({
  schemaVersion: 1, title: 'Pro koho to je?',
  blocks: [{ type: 'choice', key: 'audience', label: 'Pro koho to je?', mode: 'single', options: [
    { value: 'us', label: 'Jen pro nás', description: 'Bez registrace a plateb.' },
    { value: 'companies', label: 'Pro jiné firmy' },
  ] }],
  actions: [{ key: 'send', label: 'Odeslat', style: 'primary', submits: true }],
  ...over,
})
const reasonOf = (args: unknown): string => {
  const read = readCardPostInput(args)
  assert.equal(read.ok, false)
  return read.ok ? '' : read.reason
}

test('a card sent as its JSON text is the same card', () => {
  const written = readCardPostInput({ card: question(), wait: true })
  assert.equal(written.ok, true)
  assert.deepEqual(readCardPostInput({ card: JSON.stringify(question()), wait: true }), written)
  const lists = question()
  assert.deepEqual(readCardPostInput({
    card: { ...lists, blocks: JSON.stringify(lists.blocks), actions: JSON.stringify(lists.actions) }, wait: true,
  }), written)
  const macro = { macro: 'choice.v1', title: 'Which?', options: ['One', 'Two'], submit: 'Choose' }
  assert.deepEqual(readCardPostInput({ card: JSON.stringify(macro) }), readCardPostInput({ card: macro }))
})

test('a refused card says where and why', () => {
  assert.match(reasonOf({ card: '{"title": "Cut off", "blocks": [' }), /^card: sent as text that is not valid JSON/)
  assert.match(reasonOf({ card: { ...question(), blocks: '[{"type": "text",' } }), /^card\.blocks: sent as text/)

  const long = question()
  long.blocks[0]!.options[1]!.description = 'x'.repeat(201)
  assert.match(reasonOf({ card: long }), /^card\.blocks\.0\.options\.1\.description: .*200/)
  assert.match(reasonOf({ card: question({ actions: [{ key: 'send', label: 'x'.repeat(25), style: 'primary', submits: true }] }) }),
    /^card\.actions\.0\.label: .*24/)
  assert.match(reasonOf({ card: question({ blocks: [{ type: 'question', label: 'Who?' }] }) }), /^card\.blocks\.0: not a block a card can hold/)
  assert.doesNotMatch(reasonOf({ card: question({ schemaVersion: 2, blocks: [] }) }), /Invalid input/)
})

test('a message with no card still gets the example to copy', () => {
  assert.match(reasonOf({ message: 'Which one?' }), /card_post argument named "card"/)
})
