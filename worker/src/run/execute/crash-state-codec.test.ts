import assert from 'node:assert/strict'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { checkpointPurpose, decodeCrashState, encodeCrashState, MAX_CRASH_STATE_BYTES } from './crash-state-codec.js'

const purpose = checkpointPurpose('example-run')
const ring = { activeVersion: 'first', keys: { first: 'first fixture root' } }
const state = { iterations: 8, messages: [{ role: 'assistant', reasoning: 'Prepare the form.' }],
  pendingToolCalls: [{ arguments: { password: 'fixture form value' } }],
  signatureCounts: { 'repeat:fixture form value': 2 } }

test('checkpoint preserves exact pending calls and counters under retained deployment keys', async () => {
  const archive = await encodeCrashState(state, purpose, ring)
  assert.equal(archive.includes('fixture form value'), false)
  const rotated = { activeVersion: 'next', keys: { ...ring.keys, next: 'next fixture root' } }
  assert.deepEqual(await decodeCrashState(null, archive, purpose, rotated), state)
  await assert.rejects(decodeCrashState(null, archive, checkpointPurpose('other-run'), ring))
  await assert.rejects(decodeCrashState(null, archive, checkpointPurpose('example-run', 'child'), ring))
  await assert.rejects(decodeCrashState(null, archive, purpose, { activeVersion: 'next', keys: { next: 'next root' } }))
})

test('legacy inline and compressed checkpoints retain their original retry state', async () => {
  assert.deepEqual(await decodeCrashState(state, null, purpose), state)
  assert.deepEqual(await decodeCrashState(null, gzipSync(JSON.stringify(state)), purpose), state)
})

test('large UTF-8 state round trips and size and corruption failures stay explicit', async () => {
  const large = { content: '🦕'.repeat(1_000_001) }
  assert.deepEqual(await decodeCrashState(null, await encodeCrashState(large, purpose, ring), purpose, ring), large)
  await assert.rejects(encodeCrashState({ content: 'x'.repeat(MAX_CRASH_STATE_BYTES) }, purpose, ring), /durable-state budget/)
  await assert.rejects(decodeCrashState(null, Buffer.from('invalid gzip'), purpose))
  await assert.rejects(decodeCrashState(null, gzipSync('invalid json'), purpose))
})
