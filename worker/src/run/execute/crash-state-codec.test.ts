import assert from 'node:assert/strict'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { decodeCrashArchive, encodeCrashState, MAX_CRASH_STATE_BYTES } from './crash-state-codec.js'

test('UTF-8 bytes select lossless archive encoding before the inline boundary', async () => {
  const state = { messages: [{ content: '🦕'.repeat(1_000_001), role: 'user' }], toolResults: {} }
  const encoded = await encodeCrashState(state)
  assert.equal(encoded.json, null)
  assert.ok(encoded.archive)
  assert.deepEqual(await decodeCrashArchive(encoded.archive), state)
})

test('small state remains readable JSON and replacing an archive clears its encoding', async () => {
  const state = { messages: [{ content: 'hello', role: 'user' }], iterations: 8 }
  const encoded = await encodeCrashState(state)
  assert.equal(encoded.archive, null)
  assert.deepEqual(JSON.parse(encoded.json!), state)
})

test('a checkpoint preserves exact current tool reasoning beside historical context markers', async () => {
  const state = { messages: [
    { role: 'assistant', content: 'Earlier answer.', historicalContext: 'assistant' },
    { role: 'assistant', content: null, reasoning: 'Call the form tool.',
      toolCalls: [{ toolCallId: 'call_form', toolName: 'card_post', arguments: {} }] },
    { role: 'tool', content: 'Form saved.', toolCallId: 'call_form' },
  ] }
  const encoded = await encodeCrashState(state)
  assert.deepEqual(JSON.parse(encoded.json!), state)
})

test('state above the durable budget and corrupt archives fail explicitly', async () => {
  await assert.rejects(encodeCrashState({ content: 'x'.repeat(MAX_CRASH_STATE_BYTES) }), /durable-state budget/)
  await assert.rejects(decodeCrashArchive(Buffer.from('invalid gzip')))
  await assert.rejects(decodeCrashArchive(gzipSync('invalid json')))
})
