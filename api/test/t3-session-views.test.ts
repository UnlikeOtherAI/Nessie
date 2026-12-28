import assert from 'node:assert/strict'
import test from 'node:test'
import { matchComputers, t3SessionState } from '../src/services/dev-t3-session-catalogue.js'
import { digestT3Messages, pendingT3Requests } from '../src/services/dev-t3-session-digest.js'

test('a session has one state, and putting it away wins over what it was doing', () => {
  const state = (row: Partial<Parameters<typeof t3SessionState>[0]>) => t3SessionState({ running: false, ...row })
  assert.equal(state({ status: 'approval', running: true, section: 'active' }), 'needs_you')
  assert.equal(state({ status: 'input' }), 'needs_you')
  assert.equal(state({ running: true }), 'working')
  assert.equal(state({ status: 'waiting' }), 'working')
  assert.equal(state({ status: 'done', section: 'active' }), 'idle')
  assert.equal(state({ status: 'failed' }), 'idle')
  assert.equal(state({ status: 'approval', section: 'snoozed' }), 'snoozed')
  assert.equal(state({ running: true, settled: true }), 'settled')
  assert.equal(state({ settled: true, archived: true }), 'archived')
})

test('a computer is found by id, by its exact name, or by part of it', () => {
  const computers = [{ id: 'a1', label: 'Maxis' }, { id: 'b2', label: 'Maxis — FullSend' }, { id: 'c3', label: 'Dílna' }]
  const ids = (wanted: string) => matchComputers(computers, wanted).map(computer => computer.id)
  assert.deepEqual(ids('b2'), ['b2'])
  assert.deepEqual(ids('maxis'), ['a1'], 'the exact name wins over the longer one')
  assert.deepEqual(ids('max'), ['a1', 'b2'])
  assert.deepEqual(ids(' dílna '), ['c3'])
  assert.deepEqual(ids('minis'), [])
})

test('a page keeps every message and shortens the long ones, with their full length', () => {
  const long = 'ř'.repeat(20_000)
  const messages = [{ id: 'u', kind: 'user', text: 'Ahoj', at: null },
    ...Array.from({ length: 12 }, (_, index) => ({ id: `a${index}`, kind: 'assistant', text: long, at: null }))]
  const digest = digestT3Messages(messages)
  assert.equal(digest.length, 13)
  assert.deepEqual(digest[0], { messageId: 'u', from: 'user', at: null, text: 'Ahoj' })
  assert.ok(digest.reduce((sum, message) => sum + message.text.length, 0) <= 40_000)
  assert.ok(digest.slice(1).every(message => message.cutFrom === 20_000 && message.text.length > 0))
})

test('what a session waits for carries the wording of the item that asked', () => {
  const items = [
    { item: { id: 'i1', type: 'user_input_request', requestId: 'r1', questions: [{ id: 'q1', header: 'Větev',
      question: 'Which branch?', multiSelect: true,
      options: [{ label: 'main', description: 'The default' }, { label: 'Next', value: 'next' }] }] } },
    { item: { id: 'i2', type: 'approval_request', requestId: 'r2', prompt: 'rm -rf build', reason: 'Clean first' } },
    { item: { id: 'r3', type: 'secret_request' } },
  ]
  assert.deepEqual(pendingT3Requests([
    { id: 'r1', kind: 'user_input', status: 'pending' }, { id: 'r2', kind: 'command', status: 'pending' },
    { id: 'r3', kind: 'secret', status: 'pending' }, { id: 'r4', kind: 'command', status: 'pending' },
    { id: 'r5', kind: 'command', status: 'resolved' },
  ], items), [
    { requestId: 'r1', kind: 'question', questions: [{ id: 'q1', question: 'Which branch?', header: 'Větev',
      multiSelect: true, options: [{ value: 'main', label: 'main', description: 'The default' },
        { value: 'next', label: 'Next' }] }] },
    { requestId: 'r2', kind: 'approval', prompt: 'rm -rf build', reason: 'Clean first' },
    { requestId: 'r3', kind: 'other' },
    { requestId: 'r4', kind: 'other' },
  ])
})
