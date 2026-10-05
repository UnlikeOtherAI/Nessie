import assert from 'node:assert/strict'
import test from 'node:test'
import { decideMain } from './mock-model.mjs'

const instruction = (page) => `secure-entry ${page} https://localhost/${page} other=https://127.0.0.1`
const note = { role: 'assistant', content: 'provided for https://localhost, fill id 11111111-1111-4111-8111-111111111111 — enter it with browser_secret_fill (you never receive the value)' }
const tools = ['browser_open', 'browser_observe', 'browser_act', 'browser_tabs', 'browser_download',
  'browser_secret_request', 'browser_secret_fill'].map((name) => ({ function: { name } }))
const user = (page) => ({ role: 'user', content: instruction(page) })
const ready = { role: 'assistant', tool_calls: [{ id: 'se-p2-0-0', function: { name: 'browser_observe' } }] }
const observed = { role: 'tool', tool_call_id: 'se-p2-0-0', content: 'url: https://localhost/plain\n  1 · textbox · Password' }

test('continuation recognizes the prior card note before duplicated current-turn context', () => {
  const result = decideMain({ tools, messages: [user('plain'), note, user('plain'), ready, observed] })
  assert.match(result.toolCalls[0].toolCallId, /^se-p2-/u)
})

test('newest page cannot reuse the earlier page fill note', () => {
  const result = decideMain({ tools, messages: [user('plain'), note, user('show'), user('show')] })
  assert.equal(result.toolCalls[0].toolName, 'browser_open')
  assert.equal(result.toolCalls[0].arguments.url, 'https://localhost/show')
  assert.match(result.toolCalls[0].toolCallId, /^se-p1-/u)
})
