import assert from 'node:assert/strict'
import { test } from 'node:test'

import { SseEventNameSchema, SseEventSchema, StreamStartEventSchema } from '../realtime.js'

const runId = '00000000-0000-4000-8000-000000000001'
const threadId = '00000000-0000-4000-8000-000000000002'
const agentId = '00000000-0000-4000-8000-000000000003'
const messageId = '00000000-0000-4000-8000-000000000004'
const requester = '00000000-0000-4000-8000-000000000005'

test('stream.thinking.message carries a chunk and its pointer, and never the text', () => {
  assert.equal(SseEventNameSchema.parse('stream.thinking.message'), 'stream.thinking.message')
  const parsed = SseEventSchema.parse({
    event: 'stream.thinking.message',
    // A publisher that handed over the words anyway still puts none on the wire.
    data: { chunkId: '42', content: 'Skip step four.', messageId, runId },
  })
  assert.deepEqual(parsed.data, { chunkId: '42', messageId, runId })
  // A thought steer has no chat message to point at.
  assert.ok(SseEventSchema.safeParse({ event: 'stream.thinking.message', data: { chunkId: '43', runId } }).success)
  assert.ok(!SseEventSchema.safeParse({ event: 'stream.thinking.message', data: { runId } }).success)
})

test('stream.start carries the stored steering requester, and an older reader strips it', () => {
  const start = { agentId, rootMessageId: null, runId, steeringRequesterUserId: requester, threadId }
  assert.equal(StreamStartEventSchema.parse(start).steeringRequesterUserId, requester)
  assert.equal(StreamStartEventSchema.parse({ ...start, steeringRequesterUserId: null }).steeringRequesterUserId, null)
  // A publisher from before the field sends none.
  assert.equal(StreamStartEventSchema.parse({ agentId, runId, threadId }).steeringRequesterUserId, undefined)

  // The reader as it stood before this field: zod strips the key it does not
  // declare instead of rejecting the event, so an older replica's replay and
  // ref re-read (`mapThreadStreamEvent`) keep working.
  const olderReader = StreamStartEventSchema.omit({ steeringRequesterUserId: true })
  assert.deepEqual(olderReader.parse(start), { agentId, rootMessageId: null, runId, threadId })
})
